import { isCanonicalCommand, Opcode } from '#src/format/opcodes.js';
import { ScriptFamily, ScriptFormat } from '#src/format/ScriptFormat.js';

// A reference to an item by label, or a raw word when no item starts at the address
export type Ref = string | number;

export interface OpCommand {
	kind: 'op';
	opcode: number;
	args: number[];
	packed: boolean;
	absolute: boolean;
}

export interface CallCommand {
	kind: 'call';
	target: Ref;
}

export interface TemplateCallCommand {
	kind: 'callTemplate';
	template: string;
	// Values of the template holes, in argument order
	args: number[];
	packed: boolean;
	absolute: boolean;
}

export type Command = OpCommand | CallCommand | TemplateCallCommand;

export interface NodeItem {
	kind: 'node';
	label: string;
	selector: number;
	// Selector 0 (Indep) has exactly one branch
	branches: Command[][];
}

export interface TemplateItem {
	kind: 'template';
	label: string;
	opcode: number;
	// undefined marks a hole filled by the caller
	args: (number | undefined)[];
	packed: boolean;
	absolute: boolean;
}

export interface DataItem {
	kind: 'data';
	label: string;
	words: number[];
}

export type Item = NodeItem | TemplateItem | DataItem;

export interface ScriptHeader {
	version: number;
	hwids: number[];
	maskRom: number;
	scal: number[];
	// By format entry slot order
	entries: Ref[];
	// The config versions that select the format
	format: number[];
	// Words of getExtraHeaderIndexes()
	extra: number[];
}

export interface Script {
	format: ScriptFormat;
	header: ScriptHeader;
	// In address order, starting right after the header
	items: Item[];
}

export function getTemplateHoles(template: TemplateItem): number {
	return template.args.filter((arg) => arg == null).length;
}

// A template as the known scripts encode it: an unpacked command with canonical flags
export function isCanonicalTemplate(family: ScriptFamily, template: TemplateItem): boolean {
	return template.opcode != Opcode.NoCmd &&
		isCanonicalCommand(family, template.opcode, template.args.length, template.packed, template.absolute) &&
		!template.packed;
}
