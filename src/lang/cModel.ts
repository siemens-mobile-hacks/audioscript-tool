import { getOpcodeName, Opcode, OPCODE_MAX } from '#src/format/opcodes.js';
import { FORMAT_WORDS, getMaskRomIndex, getScalIndex, SCAL_WORDS, ScriptFormat } from '#src/format/ScriptFormat.js';
import { toIdentifier } from '#src/format/selectors.js';

// How the C-like source maps to a script: names shared by the compiler and the decompiler

export const ENTRY_PREFIX = 'entry_';
export const RAW_CALL = 'CallSubC';
// DConfJTab with the absolute bit: the entry is not relocated
const JTAB_ABSOLUTE = 'DConfJTabAbs';
export const SCAL_FIELDS = ['def', 'min', 'max'];

// HEADER({ ... });: one header for every format, its .format words select the layout
export const HEADER = 'HEADER';

export function getCaseConstant(selector: string, value: string): string {
	return toIdentifier(`${selector}_${value}`);
}

export function getCommandName(opcode: number, absolute: boolean): string {
	return absolute && opcode == Opcode.DConfJTab ? JTAB_ABSOLUTE : getOpcodeName(opcode);
}

// Commands the language can call, by name
export function findCommand(name: string): { opcode: number; absolute: boolean } | undefined {
	if (name == JTAB_ABSOLUTE)
		return { opcode: Opcode.DConfJTab, absolute: true };
	for (let opcode = 0; opcode <= OPCODE_MAX; opcode++) {
		if (opcode != Opcode.CallSubC && opcode != Opcode.CallFunT && getOpcodeName(opcode) == name)
			return { opcode, absolute: false };
	}
	return undefined;
}

export function getCommandNames(): string[] {
	const names = [JTAB_ABSOLUTE];
	for (let opcode = 0; opcode <= OPCODE_MAX; opcode++) {
		if (opcode != Opcode.CallSubC && opcode != Opcode.CallFunT)
			names.push(getOpcodeName(opcode));
	}
	return names;
}

export type HeaderField =
	| { kind: 'word'; name: string; index: number }
	| { kind: 'array'; name: string; indexes: number[] }
	| { kind: 'scal'; name: string; index: number }
	// slot: the position in ScriptFormat.entries and ScriptHeader.entries
	| { kind: 'entry'; name: string; index: number; slot: number };

// The header fields of a format, in word order
export function getHeaderFields(format: ScriptFormat): HeaderField[] {
	const fields: HeaderField[] = [
		{ kind: 'word', name: 'version', index: 0 },
		{ kind: 'array', name: 'hwid', indexes: Array.from({ length: format.hwidCount }, (_, i) => 1 + i) },
		{ kind: 'word', name: 'mask_rom', index: getMaskRomIndex(format) },
		{ kind: 'scal', name: 'scal', index: getScalIndex(format) },
	];
	for (let index = getScalIndex(format) + SCAL_WORDS; index < format.headerWords; index++) {
		const slot = format.entries.findIndex((entry) => entry.index == index);
		if (slot >= 0) {
			fields.push({ kind: 'entry', name: format.entries[slot].name, index, slot });
		} else if (index == format.formatIndex) {
			fields.push({ kind: 'array', name: 'format', indexes: Array.from({ length: FORMAT_WORDS }, (_, i) => index + i) });
			index += FORMAT_WORDS - 1;
		} else {
			fields.push({ kind: 'word', name: `reserved_${index.toString(16)}`, index });
		}
	}
	return fields;
}
