import { describe, expect, it } from 'vitest';
import { decodeScript } from '#src/bytecode/decode.js';
import { encodeScript } from '#src/bytecode/encode.js';
import { bytesFromWords } from '#src/bytecode/words.js';

const EL71_HEADER = [0x25, 0x28, 0x2E, 0x801, 0x2000, 0x2000, 0x1000, 0x1000, 0x3000, 0x3000,
	0x2000, 0x2000, 0x1000, 0x1000, 0x3000, 0x3000, 0x1E, 0, 0, 0, 0, 2, 0x16, 1, 4, 0, 0];

// No entry points: every node is found by the sweep
const DEAD_HEADER = EL71_HEADER.map((word, index) => index == 0x10 ? 0 : word);

describe('bytecode', () => {
	it('keeps a template that overlaps its caller as data', () => {
		// The template at 0x1B is four words long and runs into the node at 0x1E
		const words = bytesFromWords([...EL71_HEADER, 0x0000, 0x0001, 0x5002, 0x0001, 0x0404, 0x7C02, 0x001B, 0x1234]);
		expect(encodeScript(decodeScript(words))).toEqual(words);
	});

	it('decodes a node nothing reaches with the unknown nodes it calls', () => {
		// 0x1B calls 0x1F; neither is an entry point
		const words = bytesFromWords([...DEAD_HEADER, 0x0001, 0x0403, 0x7E01, 0x001F, 0x0001, 0x0402, 0x0000]);
		const script = decodeScript(words);
		expect(script.items.map((item) => item.kind)).toEqual(['node', 'node']);
		expect(encodeScript(script)).toEqual(words);
	});

	it('decodes a node nothing reaches with the template only it calls', () => {
		// Template 0x1B, node 0x21 whose last argument 0x0800 would read as a node without branches
		const words = bytesFromWords([...DEAD_HEADER, 0x0000, 0x0001, 0x5004, 1, 2, 3, 0x0001, 0x0404, 0x7C02, 0x001B, 0x0800]);
		const script = decodeScript(words);
		expect(script.items.map((item) => item.kind)).toEqual(['template', 'node']);
		expect(encodeScript(script)).toEqual(words);
	});
});
