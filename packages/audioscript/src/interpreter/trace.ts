import { formatHex } from '#src/bytecode/words.js';
import { getOpcodeName, isOpcodePacked } from '#src/format/opcodes.js';
import { ScriptFormat } from '#src/format/ScriptFormat.js';
import { TraceEvent } from '#src/interpreter/Interpreter.js';

function selectorText(format: ScriptFormat, selector: number, value: number): string {
	const known = format.selectors[selector];
	const name = known?.name ?? `Sel${selector}`;
	if (selector == 0)
		return name;
	return `${name} = ${known?.values[value] ?? value}`;
}

export function formatTraceEvent(format: ScriptFormat, event: TraceEvent): string | undefined {
	const indent = (depth: number) => '  '.repeat(depth);
	switch (event.type) {
		case 'select':
			return `${formatHex(event.pc)} ${indent(event.depth)}switch ${selectorText(format, event.selector, event.value)}` +
				` -> branch ${formatHex(event.branch)}, ${event.items} items`;
		case 'command': {
			const digits = isOpcodePacked(event.opcode) ? 2 : 4;
			const args = event.args.map((arg) => formatHex(arg, digits)).join(', ');
			const via = event.template != null ? ` via ${formatHex(event.template)}` : '';
			return `${formatHex(event.pc)} ${indent(event.depth)}${getOpcodeName(event.opcode)}(${args})${via} -> ${event.effect}`;
		}
		case 'call':
			return `${formatHex(event.pc)} ${indent(event.depth)}call ${formatHex(event.target)}`;
		case 'return':
			return undefined;
		case 'suspend':
			return `${formatHex(event.pc)} ${indent(event.depth)}-- suspended until the next message`;
		case 'end':
			return 'end';
		case 'exit':
			return `${formatHex(event.pc)} exit, code ${formatHex(event.code)}`;
		case 'error':
			return `${formatHex(event.pc)} error: ${event.message}`;
	}
}
