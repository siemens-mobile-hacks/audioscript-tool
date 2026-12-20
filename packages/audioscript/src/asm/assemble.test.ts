import { describe, expect, it } from 'vitest';
import { assemble } from '#src/asm/assemble.js';
import { disassemble } from '#src/asm/disassemble.js';
import { decodeScript } from '#src/bytecode/decode.js';
import { encodeScript } from '#src/bytecode/encode.js';

describe('assembly', () => {
	it('selects the layout by the format words', () => {
		expect(() => assemble('.format 2, 0x16, 1, 4\n.version 1\n.hwid 1, 2\n.mask_rom 0x801\n.scal 0,0,0,0,0,0,0,0,0,0,0,0\n'))
			.toThrow('1:9: the header needs .extra');
		expect(() => assemble('.format 2, 0x16, 3, 4\n')).toThrow('1:9: .format 2, 22, 3, 4 matches no known format');
	});

	it('reports errors with a position', () => {
		const header = '.format 2, 0x16, 1, 4\n.version 1\n.hwid 1, 2\n.mask_rom 0x801\n.scal 0,0,0,0,0,0,0,0,0,0,0,0\n' +
			'.extra 0\n.entry open, a\n.entry close, 0\n.entry add, 0\n.entry remove, 0\n.entry volume, 0\n.entry msg1642, 0\n';
		expect(() => assemble('.format 2, 0x16, 1, 4\nfoo:\n\t.node Bogus\n')).toThrow('3:8: unknown selector Bogus');
		expect(() => assemble('.format 2, 0x16, 1, 4\n.hwid 1\n')).toThrow('2:7: .hwid takes 2 words in this format, got 1');
		expect(() => assemble(header + 'a:\n\t.node Indep\n\t.case\n\t\tCallSubC nowhere\n'))
			.toThrow('16:12: nowhere is not a node');
		expect(() => assemble(header + 'a:\n\t.node Indep\n\t.case\n\t\tCallFunT a, 1\n')).toThrow('16:12: a is not a template');
	});

	it('keeps flags that differ from the opcode defaults', () => {
		const source = [
			'.format 2, 0x16, 1, 4', '.version 1', '.hwid 1, 2', '.mask_rom 0x801', '.scal 0,0,0,0,0,0,0,0,0,0,0,0',
			'.extra 0', '.entry open, a', '.entry close, a', '.entry add, a', '.entry remove, a',
			'.entry volume, a', '.entry msg1642, 0',
			'a:', '\t.node Indep', '\t.case', '\t\t@unpacked ASetAmpG 0x1234, 1', '\t\t@abs DConfJTab 0x2001, 5',
		].join('\n');
		const script = assemble(source);
		expect(disassemble(decodeScript(encodeScript(script)))).toContain('@unpacked ASetAmpG 0x1234, 0x0001');
		expect(disassemble(script)).toContain('@abs DConfJTab 0x2001, 0x0005');
	});
});
