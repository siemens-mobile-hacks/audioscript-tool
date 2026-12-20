import { Command, Item, Ref, Script } from '#src/bytecode/Script.js';
import {
	createEncodeContext,
	EncodeContext,
	encodeCommand,
	encodeTemplate,
	ScriptEncodeContext,
} from '#src/bytecode/encode.js';
import { BRANCH_ITEMS_SHIFT, formatHex, WORD_OPCODE_SHIFT } from '#src/bytecode/words.js';
import { getOpcodeName, isOpcodePacked, Opcode } from '#src/format/opcodes.js';
import { Selector, toIdentifier } from '#src/format/selectors.js';

function formatRef(ref: Ref): string {
	return typeof ref == 'number' ? formatHex(ref) : ref;
}

export function formatArg(value: number, packed: boolean): string {
	return formatHex(value, packed ? 2 : 4);
}

function getSelectorName(selectors: Selector[], selector: number): string {
	const known = selectors[selector];
	return known != null ? toIdentifier(known.name) : String(selector);
}

// Attributes for the command word bits that differ from the defaults of the opcode
function getFlagAttributes(opcode: number, packed: boolean, absolute: boolean): string[] {
	const attributes: string[] = [];
	if (packed != isOpcodePacked(opcode))
		attributes.push(packed ? '@packed' : '@unpacked');
	if (absolute)
		attributes.push('@abs');
	return attributes;
}

function formatCommand(command: Command): string {
	switch (command.kind) {
		case 'op': {
			const attributes = getFlagAttributes(command.opcode, command.packed, command.absolute);
			const args = command.args.map((arg) => formatArg(arg, command.packed));
			return [...attributes, getOpcodeName(command.opcode), args.join(', ')].filter(Boolean).join(' ');
		}
		case 'call':
			return `CallSubC ${formatRef(command.target)}`;
		case 'callTemplate': {
			const attributes = getFlagAttributes(Opcode.CallFunT, command.packed, command.absolute);
			const args = [command.template, ...command.args.map((arg) => formatArg(arg, false))];
			return [...attributes, 'CallFunT', args.join(', ')].join(' ');
		}
	}
}

interface Line {
	text: string;
	// Where the line's words are, for the listing
	listing?: { address: number; words: number[] };
}

export interface DisassembleOptions {
	// Address and encoded words of every line, as a comment
	listing?: boolean;
}

function formatItem(item: Item, address: number, selectors: Selector[], context: EncodeContext): Line[] {
	const lines: Line[] = [{ text: `${item.label}:` }];
	switch (item.kind) {
		case 'node': {
			let pc = address;
			const selectorWord = item.selector << WORD_OPCODE_SHIFT | item.branches.length;
			lines.push({ text: `\t.node ${getSelectorName(selectors, item.selector)}`, listing: { address: pc++, words: [selectorWord] } });
			for (const branch of item.branches) {
				const body = branch.map((command) => encodeCommand(command, context));
				const length = body.reduce((sum, words) => sum + words.length, 1);
				const header = branch.length == 0 ? 0 : branch.length << BRANCH_ITEMS_SHIFT | length;
				lines.push({ text: '\t.case', listing: { address: pc++, words: [header] } });
				branch.forEach((command, i) => {
					lines.push({ text: `\t\t${formatCommand(command)}`, listing: { address: pc, words: body[i] } });
					pc += body[i].length;
				});
			}
			break;
		}
		case 'template': {
			const attributes = getFlagAttributes(item.opcode, item.packed, item.absolute);
			const args = item.args.map((arg) => arg == null ? '_' : formatArg(arg, item.packed));
			lines.push({
				text: `\t${[...attributes, '.template', getOpcodeName(item.opcode)].join(' ')}` +
					`${args.length > 0 ? ', ' : ''}${args.join(', ')}`,
				listing: { address, words: encodeTemplate(item) },
			});
			break;
		}
		case 'data':
			for (let i = 0; i < item.words.length; i += 8) {
				const words = item.words.slice(i, i + 8);
				lines.push({ text: `\t.word ${words.map((word) => formatHex(word)).join(', ')}`, listing: { address: address + i, words } });
			}
			break;
	}
	return lines;
}

function getColumn(text: string): number {
	return [...text].reduce((column, char) => char == '\t' ? (column & ~3) + 4 : column + 1, 0);
}

function renderLine(line: Line, listing: boolean): string {
	if (!listing || line.listing == null)
		return line.text;
	const hex = (value: number) => value.toString(16).toUpperCase().padStart(4, '0');
	const column = getColumn(line.text);
	const padding = column < 40 ? '\t'.repeat(Math.ceil((40 - column) / 4)) : ' ';
	return `${line.text}${padding}; ${hex(line.listing.address)}: ${line.listing.words.map(hex).join(' ')}`;
}

// The lines of one item without its label line
export function disassembleItem(script: Script, item: Item, context: ScriptEncodeContext): string[] {
	return formatItem(item, context.addresses.get(item.label)!, script.format.selectors, context).slice(1).map((line) => line.text);
}

export function disassemble(script: Script, options: DisassembleOptions = {}): string {
	const { format, header } = script;
	const hex = (values: number[]) => values.map((value) => formatHex(value)).join(', ');
	const lines = [
		`.format ${hex(header.format)}`,
		`.version ${formatHex(header.version)}`,
		`.hwid ${hex(header.hwids)}`,
		`.mask_rom ${formatHex(header.maskRom)}`,
		`.scal ${hex(header.scal)}`,
	];
	if (header.extra.length > 0)
		lines.push(`.extra ${hex(header.extra)}`);
	lines.push(...format.entries.map((entry, i) => `.entry ${entry.name}, ${formatRef(header.entries[i])}`));
	const context = createEncodeContext(script);
	for (const item of script.items) {
		lines.push('');
		for (const line of formatItem(item, context.addresses.get(item.label)!, format.selectors, context))
			lines.push(renderLine(line, options.listing ?? false));
	}
	return lines.join('\n') + '\n';
}
