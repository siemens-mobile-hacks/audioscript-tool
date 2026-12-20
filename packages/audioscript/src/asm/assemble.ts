import { Command, Item, NodeItem, Ref, Script, ScriptHeader } from '#src/bytecode/Script.js';
import { findOpcode, isOpcodePacked, Opcode } from '#src/format/opcodes.js';
import { findScriptFormat, getExtraHeaderIndexes, SCAL_WORDS, ScriptFormat } from '#src/format/ScriptFormat.js';
import { findSelector } from '#src/format/selectors.js';
import { Token, TokenStream, TokenType, tokenize } from '#src/asm/lexer.js';

interface Flags {
	packed?: boolean;
	absolute: boolean;
}

class Assembler {
	private readonly tokens: TokenStream;
	// The layout that .format selects, and where .format is
	private format?: { layout: ScriptFormat; token: Token };
	private readonly header: Partial<ScriptHeader> = {};
	private readonly entries = new Map<string, Ref>();
	private readonly items: Item[] = [];
	private node?: NodeItem;
	private pendingLabel?: string;
	// Labels that calls, template calls and entry points name, checked once every item is known
	private readonly references: { label: string; kind: Item['kind']; token: Token }[] = [];

	constructor(source: string) {
		this.tokens = new TokenStream(tokenize(source));
	}

	private endOfLine(): void {
		if (!this.tokens.is(TokenType.End))
			this.tokens.expect(TokenType.Newline);
	}

	private numberList(): number[] {
		const values: number[] = [];
		if (this.tokens.is(TokenType.Newline) || this.tokens.is(TokenType.End))
			return values;
		do {
			values.push(this.tokens.expectNumber());
		} while (this.tokens.accept(TokenType.Punct, ','));
		return values;
	}

	// An address, or the label of a node
	private ref(): Ref {
		if (this.tokens.is(TokenType.Number))
			return this.tokens.expectNumber();
		return this.label('node');
	}

	private label(kind: Item['kind']): string {
		const token = this.tokens.expect(TokenType.Identifier);
		this.references.push({ label: token.text, kind, token });
		return token.text;
	}

	// A header list whose length the format sets
	private headerList(name: string, length: number): number[] {
		const token = this.tokens.peek();
		const values = this.numberList();
		if (values.length != length)
			throw this.tokens.error(`.${name} takes ${length} ${length == 1 ? 'word' : 'words'} in this format, got ${values.length}`, token);
		return values;
	}

	private flags(): Flags {
		const flags: Flags = { absolute: false };
		for (let token = this.tokens.accept(TokenType.Attribute); token != null; token = this.tokens.accept(TokenType.Attribute)) {
			if (token.text == 'packed' || token.text == 'unpacked') {
				flags.packed = token.text == 'packed';
			} else if (token.text == 'abs') {
				flags.absolute = true;
			} else {
				throw this.tokens.error(`unknown attribute @${token.text}`, token);
			}
		}
		return flags;
	}

	private requireFormat(): { layout: ScriptFormat; token: Token } {
		if (this.format == null)
			throw this.tokens.error('.format must come first');
		return this.format;
	}

	private opcode(): number {
		const token = this.tokens.expect(TokenType.Identifier);
		const opcode = findOpcode(token.text);
		if (opcode == null)
			throw this.tokens.error(`unknown opcode ${token.text}`, token);
		return opcode;
	}

	private headerDirective(name: string): void {
		switch (name) {
			case 'format': {
				const token = this.tokens.peek();
				this.header.format = this.numberList();
				const layout = findScriptFormat(this.header.format);
				if (layout == null)
					throw this.tokens.error(`.format ${this.header.format.join(', ')} matches no known format`, token);
				this.format = { layout, token };
				break;
			}
			case 'version':
				this.header.version = this.tokens.expectNumber();
				break;
			case 'hwid':
				this.header.hwids = this.headerList(name, this.requireFormat().layout.hwidCount);
				break;
			case 'mask_rom':
				this.header.maskRom = this.tokens.expectNumber();
				break;
			case 'scal':
				this.header.scal = this.headerList(name, SCAL_WORDS);
				break;
			case 'extra':
				this.header.extra = this.headerList(name, getExtraHeaderIndexes(this.requireFormat().layout).length);
				break;
			case 'entry': {
				const token = this.tokens.expect(TokenType.Identifier);
				if (!this.requireFormat().layout.entries.some((entry) => entry.name == token.text))
					throw this.tokens.error(`unknown entry ${token.text}`, token);
				this.tokens.expect(TokenType.Punct, ',');
				this.entries.set(token.text, this.ref());
				break;
			}
			default:
				throw this.tokens.error(`unknown directive .${name}`);
		}
	}

	private command(flags: Flags): Command {
		const token = this.tokens.peek();
		const opcode = this.opcode();
		if (opcode == Opcode.CallSubC)
			return { kind: 'call', target: this.ref() };
		if (opcode == Opcode.CallFunT) {
			const template = this.label('template');
			const args = this.tokens.accept(TokenType.Punct, ',') ? this.numberList() : [];
			return { kind: 'callTemplate', template, args, packed: flags.packed ?? false, absolute: flags.absolute };
		}
		const args = this.numberList();
		if (opcode == Opcode.NoCmd && args.length > 0)
			throw this.tokens.error('NoCmd takes no arguments', token);
		return { kind: 'op', opcode, args, packed: flags.packed ?? isOpcodePacked(opcode), absolute: flags.absolute };
	}

	private statement(): void {
		const flags = this.flags();
		const directive = this.tokens.accept(TokenType.Directive);
		if (directive == null) {
			const branch = this.node?.branches.at(-1);
			if (branch == null)
				throw this.tokens.error('command outside .case');
			branch.push(this.command(flags));
			return;
		}

		const last = this.items.at(-1);
		switch (directive.text) {
			case 'node': {
				const token = this.tokens.peek();
				const selector = this.tokens.is(TokenType.Number) ? this.tokens.expectNumber() :
					findSelector(this.requireFormat().layout.selectors, this.tokens.expect(TokenType.Identifier).text);
				if (selector == null)
					throw this.tokens.error(`unknown selector ${token.text}`, token);
				this.node = this.labelled({ kind: 'node', label: '', selector, branches: [] });
				break;
			}
			case 'case':
				if (this.node == null)
					throw this.tokens.error('.case outside .node', directive);
				this.node.branches.push([]);
				break;
			case 'template': {
				const opcode = this.opcode();
				const args: (number | undefined)[] = [];
				while (this.tokens.accept(TokenType.Punct, ','))
					args.push(this.tokens.accept(TokenType.Punct, '_') ? undefined : this.tokens.expectNumber());
				this.labelled({
					kind: 'template',
					label: '',
					opcode,
					args,
					packed: flags.packed ?? false,
					absolute: flags.absolute,
				});
				break;
			}
			case 'word': {
				const words = this.numberList();
				if (this.pendingLabel == null && last?.kind == 'data') {
					last.words.push(...words);
				} else {
					this.labelled({ kind: 'data', label: '', words });
				}
				break;
			}
			default:
				this.headerDirective(directive.text);
				break;
		}
	}

	// Items take the label of the line before them
	private labelled<T extends Item>(item: T): T {
		if (this.pendingLabel == null)
			throw this.tokens.error(`.${item.kind} without a label`);
		item.label = this.pendingLabel;
		this.pendingLabel = undefined;
		this.items.push(item);
		this.node = undefined;
		return item;
	}

	assemble(): Script {
		while (!this.tokens.is(TokenType.End)) {
			if (this.tokens.accept(TokenType.Newline))
				continue;
			if (this.tokens.is(TokenType.Identifier) && this.tokens.peek(1).text == ':') {
				this.pendingLabel = this.tokens.next().text;
				this.tokens.next();
				continue;
			}
			const hadLabel = this.pendingLabel != null;
			this.statement();
			if (hadLabel && this.pendingLabel != null)
				throw this.tokens.error('a label must precede .node, .template or .word');
			this.endOfLine();
		}
		// What the header lacks is reported at .format, where it starts
		const { layout: format, token: formatToken } = this.requireFormat();
		const missing = (message: string) => this.tokens.error(message, formatToken);
		const { version, hwids, maskRom, scal, format: formatWords, extra } = this.header;
		if (version == null || hwids == null || maskRom == null || scal == null || formatWords == null)
			throw missing('the header needs .version, .hwid, .mask_rom and .scal');
		const extraCount = getExtraHeaderIndexes(format).length;
		if (extra == null && extraCount > 0)
			throw missing('the header needs .extra');
		const entries = format.entries.map((entry) => {
			const ref = this.entries.get(entry.name);
			if (ref == null)
				throw missing(`the header needs .entry ${entry.name}`);
			return ref;
		});
		for (const { label, kind, token } of this.references) {
			const item = this.items.find((other) => other.label == label);
			if (item?.kind != kind)
				throw this.tokens.error(`${label} is not a ${kind}`, token);
		}
		const header: ScriptHeader = {
			version,
			hwids,
			maskRom,
			scal,
			entries,
			format: formatWords,
			extra: extra ?? [],
		};
		return { format, header, items: this.items };
	}
}

export function assemble(source: string): Script {
	return new Assembler(source).assemble();
}
