import { getDataWordCount } from '#src/bytecode/encode.js';
import {
	BRANCH_ITEMS_SHIFT,
	BRANCH_LENGTH_MASK,
	bytesFromWords,
	WORD_COUNT_MASK,
	WORD_OPCODE_SHIFT,
	WORD_PACKED,
	wordsFromBytes,
} from '#src/bytecode/words.js';
import { Opcode } from '#src/format/opcodes.js';
import {
	detectScriptFormat,
	getFormatWords,
	getMaskRomIndex,
	getScalIndex,
	HEADER_WORDS_MAX,
	SCRIPT_FORMATS,
	ScriptFormat,
} from '#src/format/ScriptFormat.js';

export const FLASH_BASE = 0xA0000000;

const SCRIPT_WORDS_MAX = 0x8000;
const MASK_ROMS = new Set([0x0602, 0x0605, 0x0800, 0x0801]);

export interface FoundScript {
	offset: number;
	address: number;
	format: ScriptFormat;
	formatWords: number[];
	version: number;
	hwids: number[];
	maskRom: number;
	wordCount: number;
	// The firmware size table holds the size; otherwise it is where the walk from the entry points ends
	sizeFromTable: boolean;
}

function readWords(flash: Uint8Array, offset: number, maxCount: number): Uint16Array {
	return wordsFromBytes(flash.subarray(offset, offset + maxCount * 2));
}

function countBits(value: number): number {
	let count = 0;
	for (let bits = value >>> 0; bits != 0; bits >>>= 1)
		count += bits & 1;
	return count;
}

function hasValidScalSets(words: Uint16Array, format: ScriptFormat): boolean {
	const base = getScalIndex(format);
	return [base, base + 6].every((set) => words[set + 2] <= words[set] && words[set] <= words[set + 4]);
}

// The end of everything the entry points reach, or undefined when the walk leaves the image
export function measureScript(words: Uint16Array, format: ScriptFormat): number | undefined {
	const at = (index: number): number => {
		if (index >= words.length)
			throw new RangeError();
		return words[index];
	};
	try {
		let end = format.headerWords;
		const visited = new Set<number>();
		const pending = format.entries.map((entry) => at(entry.index)).filter((node) => node >= format.headerWords);
		while (pending.length > 0) {
			const node = pending.pop()!;
			if (visited.has(node))
				continue;
			visited.add(node);
			const selector = at(node) >> WORD_OPCODE_SHIFT;
			const branches = selector == 0 ? 1 : at(node) & WORD_COUNT_MASK;
			let pc = node + 1;
			for (let branch = 0; branch < branches; branch++) {
				const items = at(pc) >> BRANCH_ITEMS_SHIFT;
				const next = pc + (items != 0 ? at(pc) & BRANCH_LENGTH_MASK : 1);
				let command = pc + 1;
				for (let item = 0; item < items; item++) {
					const word = at(command);
					const opcode = word >> WORD_OPCODE_SHIFT;
					const count = word & WORD_COUNT_MASK;
					const dataWords = getDataWordCount(count, (word & WORD_PACKED) != 0);
					if (opcode == Opcode.NoCmd) {
						command++;
						continue;
					}
					if (opcode == Opcode.CallSubC) {
						const target = at(command + 1);
						// A target inside the header is not a node; the firmware would fault on it, not the search
						if (target >= format.headerWords)
							pending.push(target);
					} else if (opcode == Opcode.CallFunT) {
						// As the firmware: the template mask gives the holes and the call length
						const template = at(command + 1);
						const holes = countBits(at(template) << 16 | at(template + 1));
						const fixed = (at(template + 2) & WORD_COUNT_MASK) - holes;
						end = Math.max(end, template + 3 + Math.max(0, fixed));
						command += 2 + holes;
						continue;
					}
					command += 1 + dataWords;
				}
				end = Math.max(end, next, command);
				pc = next;
			}
		}
		at(end - 1);
		return end;
	} catch (error) {
		if (error instanceof RangeError)
			return undefined;
		throw error;
	}
}

// Every position of needle in haystack
function* findBytes(haystack: Uint8Array, needle: Uint8Array): Generator<number> {
	for (let position = haystack.indexOf(needle[0]); position >= 0; position = haystack.indexOf(needle[0], position + 1)) {
		if (needle.every((byte, i) => haystack[position + i] == byte))
			yield position;
	}
}

// Script tables hold { u16 words, u16 0, u32 pointer }
function findSizeTableEntry(flash: Uint8Array, offset: number): number | undefined {
	const view = new DataView(flash.buffer, flash.byteOffset, flash.byteLength);
	const pointer = new Uint8Array(4);
	new DataView(pointer.buffer).setUint32(0, FLASH_BASE + offset, true);
	for (const position of findBytes(flash, pointer)) {
		if (position >= 4 && position % 4 == 0 && view.getUint16(position - 2, true) == 0)
			return view.getUint16(position - 4, true);
	}
	return undefined;
}

export function findScripts(flash: Uint8Array): FoundScript[] {
	// The last two format words, ASICConf and FunConf, of every layout
	const signatures = SCRIPT_FORMATS.flatMap((format) => format.formatWords.asicConf.map((asicConf) =>
		({ values: [asicConf, format.formatWords.funConf], index: format.formatIndex + 2 })));
	const offsets = new Set<number>();
	for (const { values, index } of signatures) {
		for (const position of findBytes(flash, bytesFromWords(values))) {
			const offset = position - index * 2;
			if (offset >= 0 && offset % 2 == 0)
				offsets.add(offset);
		}
	}

	const scripts: FoundScript[] = [];
	for (const offset of [...offsets].sort((a, b) => a - b)) {
		const header = readWords(flash, offset, HEADER_WORDS_MAX);
		const format = detectScriptFormat(header);
		if (format == null || !hasValidScalSets(header, format) || !MASK_ROMS.has(header[getMaskRomIndex(format)]))
			continue;
		const reached = measureScript(readWords(flash, offset, SCRIPT_WORDS_MAX), format);
		if (reached == null)
			continue;
		const tableWords = findSizeTableEntry(flash, offset);
		const sizeFromTable = tableWords != null && tableWords >= reached && offset + tableWords * 2 <= flash.length;
		const wordCount = tableWords != null && sizeFromTable ? tableWords : reached;
		scripts.push({
			offset,
			address: FLASH_BASE + offset,
			format,
			formatWords: getFormatWords(format, header),
			version: header[0],
			hwids: Array.from(header.subarray(1, 1 + format.hwidCount)),
			maskRom: header[getMaskRomIndex(format)],
			wordCount,
			sizeFromTable,
		});
	}
	return scripts;
}

export function extractScript(flash: Uint8Array, script: FoundScript): Uint8Array {
	return flash.slice(script.offset, script.offset + script.wordCount * 2);
}
