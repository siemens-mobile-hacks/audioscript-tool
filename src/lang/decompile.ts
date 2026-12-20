import { disassemble, formatArg } from '#src/asm/disassemble.js';
import { Command, DataItem, Item, NodeItem, Ref, Script, TemplateItem } from '#src/bytecode/Script.js';
import {
	createTemplateLookup,
	EncodeContext,
	encodeNode,
	encodeTemplate,
	getHeaderWords,
	getItemAddresses,
} from '#src/bytecode/encode.js';
import { formatHex } from '#src/bytecode/words.js';
import { getOpcodeParams, isOpcodePacked, Opcode } from '#src/format/opcodes.js';
import { ScriptFormat } from '#src/format/ScriptFormat.js';
import { toIdentifier } from '#src/format/selectors.js';
import {
	ENTRY_PREFIX,
	getCaseConstant,
	getCommandName,
	getHeaderFields,
	HEADER,
	RAW_CALL,
	SCAL_FIELDS,
} from '#src/lang/cModel.js';

export interface DecompileOptions {
	// Name the node of an entry point after it
	entryNames?: boolean;
}

function formatArgs(opcode: number, args: number[], packed: boolean): string {
	if (opcode == Opcode.WaitMS)
		return args.join(', ');
	return args.map((arg) => formatArg(arg, packed)).join(', ');
}

// What C can say: canonical command words, known argument counts and unpacked templates
function isCommandExpressible(format: ScriptFormat, command: Command, templates: Map<string, TemplateItem>): boolean {
	switch (command.kind) {
		case 'op': {
			if (command.packed != isOpcodePacked(command.opcode))
				return false;
			if (command.absolute && command.opcode != Opcode.DConfJTab)
				return false;
			const params = getOpcodeParams(format.family, command.opcode);
			return params == null ? command.args.length > 0 : params.length == command.args.length;
		}
		case 'call':
			return true;
		case 'callTemplate':
			return !command.packed && !command.absolute && isTemplateExpressible(format, templates.get(command.template)!);
	}
}

function isTemplateExpressible(format: ScriptFormat, template: TemplateItem): boolean {
	if (template.packed || isOpcodePacked(template.opcode) || template.opcode == Opcode.NoCmd)
		return false;
	if (template.absolute && template.opcode != Opcode.DConfJTab)
		return false;
	const params = getOpcodeParams(format.family, template.opcode);
	return params == null ? template.args.length > 0 : params.length == template.args.length;
}

class Decompiler {
	private readonly names = new Map<string, string>();
	private readonly addresses: Map<string, number>;
	private readonly templates = new Map<string, TemplateItem>();
	// Items C cannot express, kept as data; calls to them become raw addresses
	private readonly raw = new Set<string>();
	// Nodes that the source names as functions
	private readonly functions = new Set<string>();
	private listing?: string[];

	constructor(private readonly script: Script, options: DecompileOptions) {
		this.addresses = getItemAddresses(script);
		for (const item of script.items) {
			if (item.kind == 'template')
				this.templates.set(item.label, item);
		}
		for (const item of script.items) {
			if (!this.expressible(item)) {
				this.raw.add(item.label);
			} else if (item.kind == 'node') {
				this.functions.add(item.label);
			}
		}

		if (options.entryNames ?? true) {
			const labels = new Set(script.items.map((item) => item.label));
			script.format.entries.forEach((entry, i) => {
				const ref = script.header.entries[i];
				const name = ENTRY_PREFIX + entry.name;
				if (typeof ref == 'string' && this.functions.has(ref) && !this.names.has(ref) && !labels.has(name))
					this.names.set(ref, name);
			});
		}
	}

	private expressible(item: Item): boolean {
		const format = this.script.format;
		if (item.kind == 'template')
			return isTemplateExpressible(format, item);
		if (item.kind == 'node' && item.selector >= format.selectors.length)
			return false;
		if (item.kind == 'node')
			return item.branches.every((branch) => branch.every((command) => isCommandExpressible(format, command, this.templates)));
		return true;
	}

	private rawItem(item: NodeItem | TemplateItem, address: number): string[] {
		const context: EncodeContext = {
			...createTemplateLookup(this.script.items),
			resolve: (ref) => typeof ref == 'number' ? ref : this.addresses.get(ref)!,
		};
		const words = item.kind == 'node' ? encodeNode(item, context) : encodeTemplate(item);
		const data: DataItem = { kind: 'data', label: `raw_${address.toString(16).padStart(4, '0')}`, words };
		return [`/* ${formatHex(address)} */`, ...this.rawComment(item), ...this.dataLines(data)];
	}

	private name(label: string): string {
		return this.names.get(label) ?? label;
	}

	private callTarget(ref: Ref): string {
		if (typeof ref == 'number')
			return `${RAW_CALL}(${formatHex(ref)});`;
		if (!this.functions.has(ref))
			return `${RAW_CALL}(${formatHex(this.addresses.get(ref)!)}); /* ${ref} */`;
		return `${this.name(ref)}();`;
	}

	private command(command: Command): string {
		switch (command.kind) {
			case 'op':
				return `${getCommandName(command.opcode, command.absolute)}(${formatArgs(command.opcode, command.args, command.packed)});`;
			case 'call':
				return this.callTarget(command.target);
			case 'callTemplate':
				return `${command.template}(${command.args.map((arg) => formatArg(arg, false)).join(', ')});`;
		}
	}

	private body(commands: Command[], indent: string): string[] {
		return commands.map((command) => indent + this.command(command));
	}

	private node(node: NodeItem): string[] {
		const format = this.script.format;
		if (node.selector == 0)
			return this.body(node.branches[0], '\t');

		const selector = format.selectors[node.selector];
		const label = (value: number) => {
			const name = selector.values[value];
			return name != null ? getCaseConstant(selector.name, name) : String(value);
		};
		const groups: { values: number[]; body: string[] }[] = [];
		node.branches.forEach((branch, value) => {
			const body = this.body(branch, '\t\t\t');
			// Empty branches are left out, except the last branch, which gives the branch count
			if (branch.length == 0 && value != node.branches.length - 1)
				return;
			const group = groups.find((other) => other.body.join('\n') == body.join('\n'));
			if (group != null) {
				group.values.push(value);
			} else {
				groups.push({ values: [value], body });
			}
		});
		const lines = [`\tswitch (${toIdentifier(selector.name)}) {`];
		for (const group of groups) {
			for (const value of group.values)
				lines.push(`\t\tcase ${label(value)}:`);
			lines.push(...group.body, '\t\t\tbreak;');
		}
		lines.push('\t}');
		return lines;
	}

	private item(item: Item, address: number): string[] {
		const comment = `/* ${formatHex(address)} */`;
		switch (item.kind) {
			case 'node':
				return [comment, `void ${this.name(item.label)}(void) {`, ...this.node(item), '}'];
			case 'template': {
				const params = item.args.flatMap((arg, i) => arg == null ? [`uint16_t a${i}`] : []);
				const args = item.args.map((arg, i) => arg == null ? `a${i}` : formatArg(arg, false)).join(', ');
				return [
					comment,
					`static inline void ${item.label}(${params.length > 0 ? params.join(', ') : 'void'}) {`,
					`\t${getCommandName(item.opcode, item.absolute)}(${args});`,
					'}',
				];
			}
			case 'data':
				return [comment, ...this.dataLines(item)];
		}
	}

	private dataLines(item: DataItem): string[] {
		const rows: string[] = [];
		for (let i = 0; i < item.words.length; i += 8)
			rows.push('\t' + item.words.slice(i, i + 8).map((word) => formatHex(word)).join(', ') + ',');
		return [`const uint16_t ${item.label}[] = {`, ...rows, '};'];
	}

	// The assembly of an item C cannot express
	private rawComment(item: Item): string[] {
		// The whole script, so that calls resolve; the item ends at the blank line
		this.listing ??= disassemble(this.script).split('\n');
		const start = this.listing.findIndex((line) => line.startsWith(`${item.label}:`));
		const end = this.listing.indexOf('', start);
		const body = this.listing.slice(start + 1, end < 0 ? undefined : end).map((line) => ` *${line.replace(/\s*;.*$/, '')}`);
		return [`/* ${item.label}: no C form for its encoding`, ...body, ' */'];
	}

	private header(): string[] {
		const { format, header } = this.script;
		const hex = (values: number[]) => values.map((value) => formatHex(value)).join(', ');
		const lines = [`${HEADER}({`];
		// Entry points come from the header itself: the words only hold the other fields
		const words = getHeaderWords(this.script, () => 0);
		for (const field of getHeaderFields(format)) {
			switch (field.kind) {
				case 'word':
					if (field.name.startsWith('reserved_') && words[field.index] == 0)
						break;
					lines.push(`\t.${field.name} = ${formatHex(words[field.index])},`);
					break;
				case 'array':
					lines.push(`\t.${field.name} = { ${hex(field.indexes.map((index) => words[index]))} },`);
					break;
				case 'scal':
					lines.push('\t.scal = {');
					for (let set = 0; set < 2; set++) {
						const values = SCAL_FIELDS.map((name, i) =>
							`.${name} = { ${hex(header.scal.slice(set * 6 + i * 2, set * 6 + i * 2 + 2))} }`);
						lines.push(`\t\t{ ${values.join(', ')} },`);
					}
					lines.push('\t},');
					break;
				case 'entry': {
					const ref = header.entries[field.slot];
					if (ref === 0)
						break;
					lines.push(`\t.${field.name} = ${this.entryValue(ref)},`);
					break;
				}
			}
		}
		lines.push('});');
		return lines;
	}

	private entryValue(ref: Ref): string {
		if (typeof ref == 'string' && this.functions.has(ref))
			return this.name(ref);
		return formatHex(typeof ref == 'number' ? ref : this.addresses.get(ref)!);
	}

	decompile(): string {
		const lines = this.header();
		for (const item of this.script.items) {
			const address = this.addresses.get(item.label)!;
			const raw = this.raw.has(item.label) && item.kind != 'data';
			lines.push('', ...(raw ? this.rawItem(item, address) : this.item(item, address)));
		}
		return lines.join('\n') + '\n';
	}
}

export function decompile(script: Script, options: DecompileOptions = {}): string {
	return new Decompiler(script, options).decompile();
}
