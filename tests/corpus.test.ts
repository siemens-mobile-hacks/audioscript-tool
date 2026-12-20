import { describe, expect, it } from 'vitest';
import { assemble } from '#src/asm/assemble.js';
import { disassemble } from '#src/asm/disassemble.js';
import { decodeScript } from '#src/bytecode/decode.js';
import { encodeScript } from '#src/bytecode/encode.js';
import { bytesFromWords } from '#src/bytecode/words.js';
import { ScriptFamily } from '#src/format/ScriptFormat.js';
import { extractScript, FLASH_BASE, findScripts } from '#src/fullflash.js';
import { Interpreter } from '#src/interpreter/Interpreter.js';
import { compile } from '#src/lang/compile.js';
import { decompile } from '#src/lang/decompile.js';
import { loadSampleScripts } from '#tests/samples.js';

// Every script of tests/scripts goes through every stage

// Address and words of each `; ADDR: WORDS` listing comment
function parseListing(listing: string): { address: number; words: number[] }[] {
	return [...listing.matchAll(/; ([0-9A-F]{4}): ((?:[0-9A-F]{4} ?)+)/g)].map((match) => ({
		address: Number.parseInt(match[1], 16),
		words: match[2].trim().split(' ').map((word) => Number.parseInt(word, 16)),
	}));
}

describe.each(loadSampleScripts())('$name', ({ words }) => {
	const script = decodeScript(words);

	it('decodes and encodes to the same bytes', () => {
		expect(encodeScript(script)).toEqual(words);
		// Everything decodes to nodes and templates, except the trailing word of PMB8876 scripts
		const data = script.items.filter((item) => item.kind == 'data');
		const trailer = script.format.family == ScriptFamily.PMB8876 ? [{ kind: 'data', words: [0xB71F] }] : [];
		expect(data).toMatchObject(trailer);
		expect(script.items.at(-1)).toMatchObject(trailer[0] ?? {});
	});

	it('decompiles to C-like source that compiles to the same bytes', () => {
		const source = decompile(script);
		expect(source).not.toContain('const uint16_t raw_');
		expect(encodeScript(compile(source))).toEqual(words);
	});

	it('disassembles to assembly that assembles to the same bytes', () => {
		expect(encodeScript(assemble(disassemble(script)))).toEqual(words);
	});

	it('lists the words of every line and assembles the listing', () => {
		const listing = disassemble(script, { listing: true });
		for (const { address, words: listed } of parseListing(listing))
			expect([address, ...words.subarray(address, address + listed.length)]).toEqual([address, ...listed]);
		expect(encodeScript(assemble(listing))).toEqual(words);
	});

	it('runs every entry point', () => {
		for (const entry of script.format.entries) {
			const interpreter = new Interpreter(words, { autoResume: true });
			expect([entry.name, interpreter.run(entry.name)]).not.toEqual([entry.name, 'error']);
		}
	});

	it('is found and extracted from a fullflash', () => {
		const bytes = bytesFromWords(words);
		const offset = 0x1002;
		const flash = new Uint8Array(0x40000);
		flash.set(bytes, offset);
		const view = new DataView(flash.buffer);
		view.setUint16(0x38000, words.length, true);
		view.setUint32(0x38004, FLASH_BASE + offset, true);
		const found = findScripts(flash);
		expect(found.map((item) => item.address)).toEqual([FLASH_BASE + offset]);
		expect(found[0].sizeFromTable).toBe(true);
		expect(extractScript(flash, found[0])).toEqual(bytes);
	});
});
