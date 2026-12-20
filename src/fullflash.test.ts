import { describe, expect, it } from 'vitest';
import { bytesFromWords } from '#src/bytecode/words.js';
import { FLASH_BASE, findScripts } from '#src/fullflash.js';
import { loadSampleScripts } from '#tests/samples.js';

describe('fullflash', () => {
	const samples = new Map(loadSampleScripts().map((sample) => [sample.name, bytesFromWords(sample.words)]));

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

	it('measures a script without a size table by walking it', () => {
		const script = samples.get('EL71')!;
		const found = findScripts(makeFlash(script, false));
		expect(found[0].sizeFromTable).toBe(false);
		// The trailing word is reached by nothing
		expect(found[0].wordCount).toBe(script.length / 2 - 1);
	});
});
