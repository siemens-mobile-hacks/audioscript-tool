import { describe, expect, it } from 'vitest';
import { Opcode } from '#src/format/opcodes.js';
import { SCRIPT_FORMATS } from '#src/format/ScriptFormat.js';
import { TraceEvent } from '#src/interpreter/Interpreter.js';
import { formatTraceEvent } from '#src/interpreter/trace.js';

describe('trace', () => {
	const format = SCRIPT_FORMATS[0];

	it('names selector values and indents by call depth', () => {
		expect(formatTraceEvent(format, { type: 'select', pc: 0x20, depth: 1, selector: 2, value: 8, branch: 0x30, items: 2 }))
			.toBe('0x0020   switch Action = Record BT -> branch 0x0030, 2 items');
		expect(formatTraceEvent(format, { type: 'select', pc: 0x20, depth: 0, selector: 2, value: 40, branch: 0x30, items: 0 }))
			.toBe('0x0020 switch Action = 40 -> branch 0x0030, 0 items');
	});

	it('prints packed arguments as bytes and the template a command comes from', () => {
		const event: TraceEvent = { type: 'command', pc: 0x40, depth: 0, opcode: Opcode.ASetAmpG, args: [4, 0x39], template: 0x1B, effect: 'gain' };
		expect(formatTraceEvent(format, event)).toBe('0x0040 ASetAmpG(0x04, 0x39) via 0x001B -> gain');
		expect(formatTraceEvent(format, { type: 'return', pc: 0x40, depth: 1 })).toBeUndefined();
	});
});
