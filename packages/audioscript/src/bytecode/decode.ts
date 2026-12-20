import { Command, DataItem, getTemplateHoles, Item, NodeItem, Ref, Script, ScriptHeader, TemplateItem } from '#src/bytecode/Script.js';
import { encodeNode, encodeTemplate, getDataWordCount } from '#src/bytecode/encode.js';
import {
	BRANCH_ITEMS_SHIFT,
	BRANCH_LENGTH_MASK,
	WORD_ABSOLUTE,
	WORD_COUNT_MASK,
	WORD_OPCODE_SHIFT,
	WORD_PACKED,
	wordsFromBytes,
} from '#src/bytecode/words.js';
import { getOpcodeParams, isOpcodeNamed, isOpcodePacked, Opcode } from '#src/format/opcodes.js';
import {
	detectScriptFormat,
	getExtraHeaderIndexes,
	getFormatWords,
	getMaskRomIndex,
	getScalIndex,
	SCAL_WORDS,
	ScriptFormat,
} from '#src/format/ScriptFormat.js';

interface ParsedNode {
	node: NodeItem;
	size: number;
	subs: number[];
	templates: ParsedTemplate[];
}

interface ParsedTemplate {
	address: number;
	template: TemplateItem;
	size: number;
}

function getNodeLabel(address: number): string {
	return `sub_${address.toString(16).padStart(4, '0')}`;
}

function getTemplateLabel(address: number): string {
	return `tpl_${address.toString(16).padStart(4, '0')}`;
}

function getDataLabel(address: number): string {
	return `data_${address.toString(16).padStart(4, '0')}`;
}

function sameWords(words: ArrayLike<number>, address: number, encoded: number[]): boolean {
	return encoded.every((word, i) => words[address + i] == word);
}

export function decodeHeader(words: ArrayLike<number>, format: ScriptFormat): ScriptHeader {
	const scal = getScalIndex(format);
	return {
		version: words[0],
		hwids: Array.from({ length: format.hwidCount }, (_, i) => words[1 + i]),
		maskRom: words[getMaskRomIndex(format)],
		scal: Array.from({ length: SCAL_WORDS }, (_, i) => words[scal + i]),
		entries: format.entries.map((entry) => words[entry.index]),
		format: getFormatWords(format, words),
		extra: getExtraHeaderIndexes(format).map((index) => words[index]),
	};
}

// Words that do not re-encode identically stay data
function tryEncode(encode: () => number[]): number[] | undefined {
	try {
		return encode();
	} catch {
		return undefined;
	}
}

class Decoder {
	private readonly owners: (number | undefined)[];
	private readonly items = new Map<number, Item>();

	constructor(private readonly words: Uint16Array, private readonly format: ScriptFormat) {
		this.owners = new Array(words.length).fill(undefined);
	}

	private isFree(address: number, size: number): boolean {
		for (let i = address; i < address + size; i++) {
			if (this.owners[i] != null)
				return false;
		}
		return true;
	}

	private claim(address: number, size: number, item: Item): void {
		for (let i = address; i < address + size; i++)
			this.owners[i] = address;
		this.items.set(address, item);
	}

	private parseTemplate(address: number): ParsedTemplate | undefined {
		const words = this.words;
		if (address < this.format.headerWords || address + 3 > words.length)
			return undefined;
		const mask = (words[address] << 16 | words[address + 1]) >>> 0;
		const word = words[address + 2];
		const count = word & WORD_COUNT_MASK;
		if ((word & WORD_PACKED) != 0 || mask >>> count != 0)
			return undefined;
		const args: (number | undefined)[] = [];
		let fixed = address + 3;
		for (let i = 0; i < count; i++) {
			if ((mask >>> i & 1) != 0) {
				args.push(undefined);
			} else {
				if (fixed >= words.length)
					return undefined;
				args.push(words[fixed++]);
			}
		}
		const template: TemplateItem = {
			kind: 'template',
			label: getTemplateLabel(address),
			opcode: word >> WORD_OPCODE_SHIFT,
			args,
			packed: false,
			absolute: (word & WORD_ABSOLUTE) != 0,
		};
		const encoded = tryEncode(() => encodeTemplate(template));
		if (encoded == null || !sameWords(words, address, encoded))
			return undefined;
		return { address, template, size: encoded.length };
	}

	private getTemplate(address: number): ParsedTemplate | undefined {
		const item = this.items.get(address);
		if (item != null)
			return item.kind == 'template' ? { address, template: item, size: 0 } : undefined;
		const parsed = this.parseTemplate(address);
		return parsed != null && this.isFree(address, parsed.size) ? parsed : undefined;
	}

	private parseNode(address: number): ParsedNode | undefined {
		const words = this.words;
		const end = words.length;
		if (address < this.format.headerWords || address >= end)
			return undefined;
		const selectorWord = words[address];
		const selector = selectorWord >> WORD_OPCODE_SHIFT;
		const branchCount = selector == 0 ? 1 : selectorWord & WORD_COUNT_MASK;
		const subs: number[] = [];
		const templates = new Map<number, ParsedTemplate>();
		const branches: Command[][] = [];
		let pc = address + 1;
		for (let b = 0; b < branchCount; b++) {
			if (pc >= end)
				return undefined;
			const header = words[pc];
			const items = header >> BRANCH_ITEMS_SHIFT;
			const next = pc + (items != 0 ? header & BRANCH_LENGTH_MASK : 1);
			const branch: Command[] = [];
			let c = pc + 1;
			for (let i = 0; i < items; i++) {
				if (c >= end)
					return undefined;
				const word = words[c];
				const opcode = word >> WORD_OPCODE_SHIFT;
				const packed = (word & WORD_PACKED) != 0;
				const absolute = (word & WORD_ABSOLUTE) != 0;
				const count = word & WORD_COUNT_MASK;
				if (opcode == Opcode.NoCmd) {
					branch.push({ kind: 'op', opcode, args: [], packed, absolute });
					c++;
				} else if (opcode == Opcode.CallSubC) {
					if (c + 1 >= end)
						return undefined;
					subs.push(words[c + 1]);
					branch.push({ kind: 'call', target: words[c + 1] });
					c += 1 + getDataWordCount(count, packed);
				} else if (opcode == Opcode.CallFunT) {
					if (c + 1 >= end)
						return undefined;
					const template = templates.get(words[c + 1]) ?? this.getTemplate(words[c + 1]);
					if (template == null)
						return undefined;
					templates.set(template.address, template);
					const holes = getTemplateHoles(template.template);
					if (c + 2 + holes > end)
						return undefined;
					branch.push({
						kind: 'callTemplate',
						template: template.template.label,
						args: Array.from(words.subarray(c + 2, c + 2 + holes)),
						packed,
						absolute,
					});
					c += 2 + holes;
				} else {
					const dataWords = getDataWordCount(count, packed);
					if (c + 1 + dataWords > end)
						return undefined;
					const data = Array.from(words.subarray(c + 1, c + 1 + dataWords));
					const args = packed ? data.flatMap((value) => [value >> 8, value & 0xFF]).slice(0, count) : data;
					branch.push({ kind: 'op', opcode, args, packed, absolute });
					c += 1 + dataWords;
				}
			}
			branches.push(branch);
			pc = next;
		}

		const node: NodeItem = { kind: 'node', label: getNodeLabel(address), selector, branches };
		// Calls hold addresses; template calls name the templates parsed above
		const parsedTemplate = (label: string) => [...templates.values()].find((t) => t.template.label == label)!;
		const encoded = tryEncode(() => encodeNode(node, {
			resolve: (ref: Ref) => typeof ref == 'number' ? ref : parsedTemplate(ref).address,
			getTemplate: (label: string) => parsedTemplate(label).template,
		}));
		if (encoded == null || !sameWords(words, address, encoded))
			return undefined;
		return { node, size: encoded.length, subs, templates: [...templates.values()] };
	}

	private tryClaimNode(address: number): ParsedNode | undefined {
		if (this.items.has(address))
			return undefined;
		const parsed = this.parseNode(address);
		if (parsed == null || !this.isFree(address, parsed.size))
			return undefined;
		// New templates must not overlap the node, each other or anything claimed
		const ranges: [number, number][] = [[address, address + parsed.size]];
		for (const template of parsed.templates) {
			if (this.items.has(template.address))
				continue;
			const range: [number, number] = [template.address, template.address + template.size];
			if (!this.isFree(range[0], template.size) || ranges.some(([start, end]) => range[0] < end && start < range[1]))
				return undefined;
			ranges.push(range);
		}
		this.claim(address, parsed.size, parsed.node);
		for (const template of parsed.templates) {
			if (!this.items.has(template.address))
				this.claim(template.address, template.size, template.template);
		}
		return parsed;
	}

	private walkReachable(roots: number[]): void {
		const pending = [...roots];
		while (pending.length > 0) {
			const address = pending.pop()!;
			const parsed = this.tryClaimNode(address);
			if (parsed != null)
				pending.push(...parsed.subs);
		}
	}

	// A node no entry point reaches, with the unknown nodes and templates it uses: every node must decode and have a
	// branch, every new template must look like one the firmware runs, and all of them must fit in free words without
	// overlapping
	private tryClaimDeadNodes(root: number): ParsedNode | undefined {
		const nodes = new Map<number, ParsedNode>();
		const templates = new Map<number, ParsedTemplate>();
		const pending = [root];
		while (pending.length > 0) {
			const address = pending.pop()!;
			if (nodes.has(address) || this.items.get(address)?.kind == 'node')
				continue;
			const parsed = this.items.has(address) ? undefined : this.parseNode(address);
			if (parsed == null || parsed.node.branches.length == 0)
				return undefined;
			for (const template of parsed.templates) {
				if (this.items.has(template.address))
					continue;
				if (!this.isPlausibleTemplate(template.template))
					return undefined;
				templates.set(template.address, template);
			}
			nodes.set(address, parsed);
			pending.push(...parsed.subs);
		}
		const ranges = [
			...[...nodes.entries()].map(([address, parsed]) => [address, parsed.size]),
			...[...templates.values()].map((template) => [template.address, template.size]),
		];
		if (ranges.some(([address, size]) => !this.isFree(address, size)))
			return undefined;
		if (ranges.some(([start, size], i) => ranges.some(([other, otherSize], j) =>
			i != j && start < other + otherSize && other < start + size)))
			return undefined;
		for (const [address, parsed] of nodes)
			this.claim(address, parsed.size, parsed.node);
		for (const template of templates.values())
			this.claim(template.address, template.size, template.template);
		return nodes.get(root);
	}

	private sweepDeadNodes(): void {
		const selectorCount = this.format.selectors.length;
		let changed = true;
		while (changed) {
			changed = false;
			for (let address = this.format.headerWords; address < this.words.length; address++) {
				if (this.owners[address] != null || this.words[address] >> WORD_OPCODE_SHIFT >= selectorCount)
					continue;
				const parsed = this.tryClaimDeadNodes(address);
				if (parsed != null) {
					changed = true;
					address += parsed.size - 1;
				}
			}
		}
	}

	// A template nothing calls must look like one the firmware runs: holes, a known opcode with its argument count
	// and canonical flags
	private isPlausibleTemplate(template: TemplateItem): boolean {
		const { opcode, args, absolute } = template;
		const params = getOpcodeParams(this.format.family, opcode);
		return args.includes(undefined) && isOpcodeNamed(opcode) && !isOpcodePacked(opcode) &&
			(!absolute || opcode == Opcode.DConfJTab) && (params == null || params.length == args.length);
	}

	// Templates nothing calls
	private sweepDeadTemplates(): boolean {
		let changed = false;
		for (let address = this.format.headerWords; address < this.words.length; address++) {
			if (this.owners[address] != null)
				continue;
			const parsed = this.parseTemplate(address);
			if (parsed == null || !this.isPlausibleTemplate(parsed.template) || !this.isFree(address, parsed.size))
				continue;
			this.claim(address, parsed.size, parsed.template);
			address += parsed.size - 1;
			changed = true;
		}
		return changed;
	}

	decode(): Script {
		const words = this.words;
		const format = this.format;
		const header = decodeHeader(words, format);
		this.walkReachable(format.entries.map((entry) => words[entry.index]));
		do {
			this.sweepDeadNodes();
		} while (this.sweepDeadTemplates());

		for (let address = format.headerWords; address < words.length;) {
			if (this.owners[address] != null) {
				address++;
				continue;
			}
			const start = address;
			while (address < words.length && this.owners[address] == null)
				address++;
			const data: DataItem = {
				kind: 'data',
				label: getDataLabel(start),
				words: Array.from(words.subarray(start, address)),
			};
			this.claim(start, address - start, data);
		}

		const toRef = (address: Ref): Ref => {
			const item = typeof address == 'number' ? this.items.get(address) : undefined;
			return item?.kind == 'node' ? item.label : address;
		};
		const items = [...this.items.entries()].sort(([a], [b]) => a - b).map(([, item]) => item);
		for (const item of items) {
			if (item.kind != 'node')
				continue;
			for (const branch of item.branches) {
				for (const command of branch) {
					if (command.kind == 'call')
						command.target = toRef(command.target);
				}
			}
		}
		header.entries = header.entries.map(toRef);
		return { format, header, items };
	}
}

// A script image: 16-bit little-endian words
export function decodeScript(data: Uint8Array, format?: ScriptFormat): Script {
	if (data.length % 2 != 0)
		throw new Error('a script is 16-bit words: odd number of bytes');
	const words = wordsFromBytes(data);
	const detected = format ?? detectScriptFormat(words);
	if (detected == null)
		throw new Error('not an audio script');
	return new Decoder(words, detected).decode();
}
