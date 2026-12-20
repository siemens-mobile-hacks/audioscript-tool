import {
	Command,
	getTemplateHoles,
	Item,
	NodeItem,
	Ref,
	Script,
	TemplateItem,
} from '#src/bytecode/Script.js';
import { Opcode } from '#src/format/opcodes.js';
import {
	FORMAT_WORDS,
	getExtraHeaderIndexes,
	getMaskRomIndex,
	getScalIndex,
	isFormat,
	SCAL_WORDS,
} from '#src/format/ScriptFormat.js';
import {
	BRANCH_ITEMS_MAX,
	BRANCH_ITEMS_SHIFT,
	BRANCH_LENGTH_MASK,
	bytesFromWords,
	WORD_ABSOLUTE,
	WORD_COUNT_MASK,
	WORD_OPCODE_SHIFT,
	WORD_PACKED,
} from '#src/bytecode/words.js';

export interface EncodeContext {
	resolve(ref: Ref): number;
	getTemplate(label: string): TemplateItem;
}

function check(condition: boolean, message: string): asserts condition {
	if (!condition)
		throw new Error(message);
}

export function getDataWordCount(count: number, packed: boolean): number {
	return packed ? (count + 1) >> 1 : count;
}

function packArgs(args: number[], packed: boolean): number[] {
	if (!packed) {
		for (const arg of args)
			check(arg >= 0 && arg <= 0xFFFF, `argument ${arg} does not fit a word`);
		return [...args];
	}
	const words: number[] = [];
	for (let i = 0; i < args.length; i += 2) {
		const high = args[i];
		const low = args[i + 1] ?? 0;
		check(high >= 0 && high <= 0xFF && low >= 0 && low <= 0xFF, 'packed argument does not fit a byte');
		words.push(high << 8 | low);
	}
	return words;
}

function makeCommandWord(opcode: number, count: number, packed: boolean, absolute: boolean): number {
	check(count <= WORD_COUNT_MASK, `${count} arguments, at most ${WORD_COUNT_MASK}`);
	return opcode << WORD_OPCODE_SHIFT | (packed ? WORD_PACKED : 0) | (absolute ? WORD_ABSOLUTE : 0) | count;
}

export function getCommandSize(command: Command, context: Pick<EncodeContext, 'getTemplate'>): number {
	switch (command.kind) {
		case 'op':
			return command.opcode == Opcode.NoCmd ? 1 : 1 + getDataWordCount(command.args.length, command.packed);
		case 'call':
			return 2;
		case 'callTemplate':
			return 2 + getTemplateHoles(context.getTemplate(command.template));
	}
}

export function encodeCommand(command: Command, context: EncodeContext): number[] {
	switch (command.kind) {
		case 'op':
			if (command.opcode == Opcode.NoCmd) {
				check(command.args.length == 0, 'NoCmd takes no arguments');
				return [makeCommandWord(Opcode.NoCmd, 0, command.packed, command.absolute)];
			}
			return [
				makeCommandWord(command.opcode, command.args.length, command.packed, command.absolute),
				...packArgs(command.args, command.packed),
			];
		case 'call':
			return [makeCommandWord(Opcode.CallSubC, 1, false, false), context.resolve(command.target)];
		case 'callTemplate': {
			const holes = getTemplateHoles(context.getTemplate(command.template));
			check(command.args.length == holes, `${command.template} takes ${holes} arguments, got ${command.args.length}`);
			for (const arg of command.args)
				check(arg >= 0 && arg <= 0xFFFF, `argument ${arg} does not fit a word`);
			return [
				makeCommandWord(Opcode.CallFunT, holes + 1, command.packed, command.absolute),
				context.resolve(command.template),
				...command.args,
			];
		}
	}
}

export function encodeNode(node: NodeItem, context: EncodeContext): number[] {
	check(node.selector <= 0x7F, `selector ${node.selector} out of range`);
	check(node.branches.length <= WORD_COUNT_MASK, `${node.branches.length} branches, at most ${WORD_COUNT_MASK}`);
	check(node.selector != 0 || node.branches.length == 1, 'a node without selector has exactly one branch');
	const words = [node.selector << WORD_OPCODE_SHIFT | node.branches.length];
	for (const branch of node.branches) {
		if (branch.length == 0) {
			words.push(0);
			continue;
		}
		const body = branch.flatMap((command) => encodeCommand(command, context));
		check(branch.length <= BRANCH_ITEMS_MAX, `${branch.length} commands in a branch, at most ${BRANCH_ITEMS_MAX}`);
		check(body.length + 1 <= BRANCH_LENGTH_MASK, `branch of ${body.length + 1} words, at most ${BRANCH_LENGTH_MASK}`);
		words.push(branch.length << BRANCH_ITEMS_SHIFT | (body.length + 1), ...body);
	}
	return words;
}

// Unpacked templates only: [mask high, mask low, command word, fixed arguments]
export function encodeTemplate(template: TemplateItem): number[] {
	check(!template.packed, 'packed templates are not supported');
	let mask = 0;
	const fixed: number[] = [];
	template.args.forEach((arg, index) => {
		if (arg == null) {
			check(index < 32, 'template holes past argument 31');
			mask = (mask | 1 << index) >>> 0;
		} else {
			fixed.push(arg);
		}
	});
	return [
		mask >>> 16,
		mask & 0xFFFF,
		makeCommandWord(template.opcode, template.args.length, template.packed, template.absolute),
		...packArgs(fixed, false),
	];
}

function getItemSize(item: Item, context: Pick<EncodeContext, 'getTemplate'>): number {
	switch (item.kind) {
		case 'node':
			return 1 + item.branches.reduce((size, branch) =>
				size + 1 + branch.reduce((sum, command) => sum + getCommandSize(command, context), 0), 0);
		case 'template':
			return 3 + item.args.filter((arg) => arg != null).length;
		case 'data':
			return item.words.length;
	}
}

export function getItemAddresses(script: Script): Map<string, number> {
	const context = createTemplateLookup(script.items);
	const addresses = new Map<string, number>();
	let address = script.format.headerWords;
	for (const item of script.items) {
		check(!addresses.has(item.label), `duplicate label ${item.label}`);
		addresses.set(item.label, address);
		address += getItemSize(item, context);
	}
	return addresses;
}

export function createTemplateLookup(items: Item[]): Pick<EncodeContext, 'getTemplate'> {
	const templates = new Map<string, TemplateItem>();
	for (const item of items) {
		if (item.kind == 'template')
			templates.set(item.label, item);
	}
	return {
		getTemplate(label: string): TemplateItem {
			const template = templates.get(label);
			check(template != null, `unknown template ${label}`);
			return template;
		},
	};
}

// The header in word order
export function getHeaderWords({ format, header }: Pick<Script, 'format' | 'header'>, resolve: (ref: Ref) => number): number[] {
	check(header.hwids.length == format.hwidCount, `the format takes ${format.hwidCount} HWIDs`);
	check(header.scal.length == SCAL_WORDS, `DSetScal defaults are ${SCAL_WORDS} words`);
	check(header.entries.length == format.entries.length, `the format has ${format.entries.length} entry points`);
	check(header.format.length == FORMAT_WORDS && isFormat(format, header.format), 'the format words select another layout');
	const extraIndexes = getExtraHeaderIndexes(format);
	check(header.extra.length == extraIndexes.length, `the format has ${extraIndexes.length} other header words`);

	const words: number[] = new Array(format.headerWords).fill(0);
	words[0] = header.version;
	header.hwids.forEach((hwid, i) => words[1 + i] = hwid);
	words[getMaskRomIndex(format)] = header.maskRom;
	header.scal.forEach((value, i) => words[getScalIndex(format) + i] = value);
	format.entries.forEach((entry, i) => words[entry.index] = resolve(header.entries[i]));
	header.format.forEach((word, i) => words[format.formatIndex + i] = word);
	extraIndexes.forEach((index, i) => words[index] = header.extra[i]);
	return words;
}

// The script image: 16-bit little-endian words
// Labels resolved to addresses and templates found by label, for encoding the items of a script one by one
export interface ScriptEncodeContext extends EncodeContext {
	addresses: Map<string, number>;
}

export function createEncodeContext(script: Script): ScriptEncodeContext {
	const addresses = getItemAddresses(script);
	return {
		...createTemplateLookup(script.items),
		addresses,
		resolve: (ref) => resolveRef(addresses, ref),
	};
}

// The address of a label, or the raw address a reference already holds
export function resolveRef(addresses: Map<string, number>, ref: Ref): number {
	if (typeof ref == 'number')
		return ref;
	const address = addresses.get(ref);
	check(address != null, `unknown label ${ref}`);
	return address;
}

export function encodeScript(script: Script): Uint8Array {
	const context = createEncodeContext(script);

	const words = getHeaderWords(script, context.resolve);
	for (const item of script.items) {
		switch (item.kind) {
			case 'node':
				words.push(...encodeNode(item, context));
				break;
			case 'template':
				words.push(...encodeTemplate(item));
				break;
			case 'data':
				words.push(...item.words);
				break;
		}
	}
	for (const word of words)
		check(Number.isInteger(word) && word >= 0 && word <= 0xFFFF, `word ${word} out of range`);
	return bytesFromWords(words);
}
