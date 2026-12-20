import { describe, expect, it } from 'vitest';
import { assemble } from '#src/asm/assemble.js';
import { decodeScript } from '#src/bytecode/decode.js';
import { encodeScript } from '#src/bytecode/encode.js';
import { wordsFromBytes } from '#src/bytecode/words.js';
import { FLASH_BASE, findScripts, measureScript } from '#src/fullflash.js';
import { loadSampleScripts } from '#tests/samples.js';

describe('fullflash', () => {
	const samples = new Map(loadSampleScripts().map((sample) => [sample.name, sample.data]));

	function makeFlash(script: Uint8Array, withTable: boolean): Uint8Array {
		const offset = 0x1002;
		const flash = new Uint8Array(0x20000);
		flash.set(script, offset);
		if (withTable) {
			const view = new DataView(flash.buffer);
			view.setUint16(0x18000, script.length / 2, true);
			view.setUint16(0x18002, 0, true);
			view.setUint32(0x18004, FLASH_BASE + offset, true);
		}
		return flash;
	}

	it('measures up to the last word the entry points reach, templates included', () => {
		const data = encodeScript(assemble([
			'.format 2, 0x16, 1, 4', '.version 1', '.hwid 1, 2', '.mask_rom 0x801', '.scal 0,0,0,0,0,0,0,0,0,0,0,0',
			'.extra 0', '.entry open, main', '.entry close, 0', '.entry add, 0', '.entry remove, 0',
			'.entry volume, 0', '.entry msg1642, 0',
			'main:', '\t.node Indep', '\t.case', '\t\tCallFunT tpl, 5',
			'tpl:', '\t.template DSetVol, _, 1, 2, 3',
		].join('\n')));
		const words = wordsFromBytes(data);
		const { format } = decodeScript(data);
		expect(measureScript(words, format)).toBe(words.length);
		// A template that runs past the image: the walk leaves it
		expect(measureScript(words.subarray(0, words.length - 1), format)).toBeUndefined();
	});

	it('measures a script without a size table by walking it', () => {
		const script = samples.get('EL71')!;
		const found = findScripts(makeFlash(script, false));
		expect(found[0].sizeFromTable).toBe(false);
		// The trailing word is reached by nothing
		expect(found[0].wordCount).toBe(script.length / 2 - 1);
	});
});
