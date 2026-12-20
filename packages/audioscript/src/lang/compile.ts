import { decodeHeader } from '#src/bytecode/decode.js';
import { createTemplateLookup, getCommandSize } from '#src/bytecode/encode.js';
import { Command, Item, NodeItem, Ref, Script, ScriptHeader, TemplateItem } from '#src/bytecode/Script.js';
import { BRANCH_ITEMS_MAX, BRANCH_LENGTH_MASK, WORD_COUNT_MASK } from '#src/bytecode/words.js';
import { getOpcodeParams, isOpcodePacked, Opcode } from '#src/format/opcodes.js';
import { findScriptFormat, FORMAT_WORDS, getScalIndex, SCAL_WORDS, ScriptFormat } from '#src/format/ScriptFormat.js';
import { toIdentifier } from '#src/format/selectors.js';
import { SourceError } from '#src/SourceError.js';
import { Decl, Expr, Initializer, Stmt } from '#src/lang/ast.js';
import { Location } from '#src/lang/cLexer.js';
import {
	findCommand,
	getCaseConstant,
	getCommandNames,
	getHeaderFields,
	HEADER,
	HeaderField,
	RAW_CALL,
	SCAL_FIELDS,
} from '#src/lang/cModel.js';
import { parseC, TYPE_NAMES } from '#src/lang/parser.js';

type FunctionDecl = Extract<Decl, { kind: 'function' }>;
type HeaderDecl = Extract<Decl, { kind: 'header' }>;

interface Template {
	item: TemplateItem;
	// For each parameter, its position among the holes
	holeOrder: number[];
}

const C_KEYWORDS = ['const', 'static', 'inline', 'enum', 'switch', 'case', 'default', 'break', ...TYPE_NAMES];

function fail(message: string, at: Location): never {
	throw new SourceError(message, at.line, at.column);
}

class Compiler {
	private readonly format: ScriptFormat;
	private readonly headerDecl: HeaderDecl;
	private readonly constants = new Map<string, number>();
	private readonly constantLocations = new Map<string, Location>();
	private readonly reserved = new Set<string>([...C_KEYWORDS, ...getCommandNames(), RAW_CALL, HEADER]);
	private readonly functions = new Map<string, FunctionDecl>();
	private readonly templates = new Map<string, Template>();
	private readonly items: Item[] = [];
	private readonly labels = new Set<string>();

	// Constants come first: the format words may use them
	constructor(private readonly decls: Decl[]) {
		for (const decl of this.decls) {
			if (decl.kind == 'define') {
				this.defineConstant(decl.name, this.evaluate(decl.value), decl.loc);
			} else if (decl.kind == 'enum') {
				let next = 0;
				for (const member of decl.members) {
					next = member.value != null ? this.evaluate(member.value) : next;
					this.defineConstant(member.name, next++, member.loc);
				}
			} else if (decl.kind == 'variable' && !decl.array) {
				if (!decl.type.isConst || decl.init?.kind != 'expr')
					fail('a scalar must be a const with a value', decl.loc);
				this.defineConstant(decl.name, this.evaluate(decl.init.expr), decl.loc);
			}
		}
		const { header, format } = this.findFormat();
		this.headerDecl = header;
		this.format = format;
		format.selectors.forEach((selector) => selector.values.forEach((value, index) => {
			const name = getCaseConstant(selector.name, value);
			const defined = this.constantLocations.get(name);
			if (defined != null)
				fail(`${name} is a selector value`, defined);
			this.constants.set(name, index);
			this.reserved.add(name);
		}));
	}

	// Constant expressions

	// C arithmetic on 32-bit int: bitwise operators and shifts are unsigned, casts truncate
	private evaluate(expr: Expr): number {
		switch (expr.kind) {
			case 'number':
				return expr.value;
			case 'ident': {
				const value = this.constants.get(expr.name);
				if (value == null)
					fail(`${expr.name} is not a constant`, expr.loc);
				return value;
			}
			case 'unary': {
				const value = this.evaluate(expr.operand);
				switch (expr.op) {
					case '-':
						return -value;
					case '+':
						return value;
					case '~':
						return ~value >>> 0;
					default:
						return value == 0 ? 1 : 0;
				}
			}
			case 'binary': {
				const left = this.evaluate(expr.left);
				const right = this.evaluate(expr.right);
				switch (expr.op) {
					case '|':
						return (left | right) >>> 0;
					case '^':
						return (left ^ right) >>> 0;
					case '&':
						return (left & right) >>> 0;
					case '<<':
						return (left << right) >>> 0;
					case '>>':
						return left < 0 ? left >> right : left >>> right;
					case '+':
						return left + right;
					case '-':
						return left - right;
					case '*':
						return left * right;
					default:
						if (right == 0)
							fail('division by zero', expr.loc);
						return expr.op == '/' ? Math.trunc(left / right) : left % right;
				}
			}
			case 'cast': {
				const value = this.evaluate(expr.operand);
				switch (expr.type) {
					case 'uint8_t':
						return value & 0xFF;
					case 'uint16_t':
						return value & 0xFFFF;
					case 'uint32_t':
					case 'unsigned':
						return value >>> 0;
					case 'int':
						return value | 0;
					default:
						return value;
				}
			}
			default:
				fail('expected a constant expression', expr.loc);
		}
	}

	private word(expr: Expr, max = 0xFFFF): number {
		const value = this.evaluate(expr);
		if (value < 0 || value > max)
			fail(`${value} is outside 0..${max}`, expr.loc);
		return value;
	}

	private defineConstant(name: string, value: number, at: Location): void {
		if (this.constants.has(name) || this.reserved.has(name))
			fail(`${name} is already defined`, at);
		this.constants.set(name, value);
		this.constantLocations.set(name, at);
	}

	// The format words of the header select the layout, as in the firmware
	private findFormat(): { header: HeaderDecl; format: ScriptFormat } {
		const headers = this.decls.filter((decl) => decl.kind == 'header');
		const header = headers[0];
		if (header == null)
			throw new SourceError(`missing the header: ${HEADER}({ ... });`, 1, 1);
		if (headers.length > 1)
			fail('only one header', headers[1].loc);
		const init = header.init;
		const item = init.kind == 'list' ?
			init.items.find(({ designators }) => designators[0]?.kind == 'field' && designators[0].name == 'format') :
			undefined;
		if (item == null)
			fail('the header needs .format', header.loc);
		const formatWords = this.wordList(item.value, FORMAT_WORDS);
		const format = findScriptFormat(formatWords);
		if (format == null)
			fail(`.format { ${formatWords.join(', ')} } matches no known format`, item.value.loc);
		return { header, format };
	}

	private declareLabel(name: string, at: Location): void {
		if (this.reserved.has(name) || this.constants.has(name))
			fail(`${name} is reserved`, at);
		if (this.labels.has(name))
			fail(`${name} is already defined`, at);
		this.labels.add(name);
	}

	// Header

	// Fields left out are 0, except the format words, which findFormat requires
	private makeHeader(decl: HeaderDecl): ScriptHeader {
		const words = new Array<number>(this.format.headerWords).fill(0);
		const entries = new Array<Ref>(this.format.entries.length).fill(0);
		const init = decl.init;
		if (init.kind != 'list')
			fail('the header takes a braced initializer', decl.loc);
		const fields = getHeaderFields(this.format);
		const assigned = new Set<string>();
		let cursor = 0;
		for (const { designators, value } of init.items) {
			if (designators.length > 0) {
				const designator = designators[0];
				if (designator.kind != 'field')
					fail('expected a field name', designator.loc);
				cursor = fields.findIndex((field) => field.name == designator.name);
				if (cursor < 0)
					fail(`the header of this format has no field ${designator.name}`, designator.loc);
				if (designators.length > 1)
					fail('nested designators are not supported, use a nested initializer', designators[1].loc);
			}
			const field = fields[cursor];
			if (field == null)
				fail('too many initializers', value.loc);
			if (assigned.has(field.name))
				fail(`.${field.name} is already set`, value.loc);
			assigned.add(field.name);
			this.headerField(field, value, words, entries);
			cursor++;
		}
		return { ...decodeHeader(words, this.format), entries };
	}

	private wordList(init: Initializer, length: number): number[] {
		if (init.kind != 'list')
			fail('expected a braced list', init.loc);
		const values = new Array<number>(length).fill(0);
		let cursor = 0;
		for (const { designators, value } of init.items) {
			if (designators.length > 0) {
				const designator = designators[0];
				if (designator.kind != 'index' || designators.length > 1)
					fail('expected an array index', designator.loc);
				cursor = this.evaluate(designator.index);
			}
			if (cursor < 0 || cursor >= length)
				fail(`index ${cursor} past ${length} elements`, value.loc);
			if (value.kind != 'expr')
				fail('expected a value', value.loc);
			values[cursor++] = this.word(value.expr);
		}
		return values;
	}

	// The length of an array without a size: one past the last element the initializer sets
	private arrayLength(init: Initializer): number {
		if (init.kind != 'list')
			fail('expected a braced list', init.loc);
		let cursor = 0;
		let length = 0;
		for (const { designators } of init.items) {
			const designator = designators[0];
			if (designator?.kind == 'index')
				cursor = this.evaluate(designator.index);
			length = Math.max(length, ++cursor);
		}
		return length;
	}

	private headerField(field: HeaderField, value: Initializer, words: number[], entries: Ref[]): void {
		switch (field.kind) {
			case 'word':
				if (value.kind != 'expr')
					fail(`${field.name} is a word`, value.loc);
				words[field.index] = this.word(value.expr);
				break;
			case 'array':
				this.wordList(value, field.indexes.length).forEach((word, i) => words[field.indexes[i]] = word);
				break;
			case 'entry': {
				if (value.kind != 'expr')
					fail(`${field.name} is an entry point`, value.loc);
				const expr = value.expr;
				if (expr.kind == 'ident' && !this.constants.has(expr.name)) {
					const target = this.functions.get(expr.name);
					if (target == null || target.isInline)
						fail(`${expr.name} is not a script function`, expr.loc);
					entries[field.slot] = expr.name;
				} else {
					entries[field.slot] = this.word(expr);
				}
				break;
			}
			case 'scal': {
				// scal = { { .def, .min, .max }, ... }: two sets, each field holds two words
				if (value.kind != 'list')
					fail('scal takes a braced list of two sets', value.loc);
				const scal = new Array<number>(SCAL_WORDS).fill(0);
				value.items.forEach(({ designators, value: set }, i) => {
					if (designators.length > 0)
						fail('scal sets are positional', designators[0].loc);
					if (i > 1)
						fail('scal has two sets', set.loc);
					if (set.kind != 'list')
						fail('a scal set takes { .def, .min, .max }', set.loc);
					let cursor = 0;
					for (const { designators: names, value: pair } of set.items) {
						if (names.length > 0) {
							const name = names[0];
							cursor = name.kind == 'field' ? SCAL_FIELDS.indexOf(name.name) : -1;
							if (cursor < 0)
								fail(`a scal set has fields ${SCAL_FIELDS.join(', ')}`, name.loc);
						}
						if (cursor >= SCAL_FIELDS.length)
							fail('too many initializers', pair.loc);
						this.wordList(pair, 2).forEach((word, j) => scal[i * 6 + cursor * 2 + j] = word);
						cursor++;
					}
				});
				scal.forEach((word, i) => words[getScalIndex(this.format) + i] = word);
				break;
			}
		}
	}

	// Functions

	private makeTemplate(decl: FunctionDecl): Template {
		const body = decl.body;
		const statement = body[0];
		if (body.length != 1 || statement?.kind != 'expr' || statement.expr.kind != 'call')
			fail('a static inline template holds one command', decl.loc);
		const call = statement.expr;
		const command = findCommand(call.callee);
		if (command == null || command.opcode == Opcode.NoCmd)
			fail(`a template body is one command, got ${call.callee}`, call.loc);
		if (isOpcodePacked(command.opcode))
			fail(`${call.callee} takes byte arguments, which templates cannot hold`, call.loc);
		this.checkArity(call.callee, command.opcode, call.args.length, call.loc);
		const params = decl.params.map((param) => param.name);
		const holeOrder = new Array<number>(params.length).fill(-1);
		let holes = 0;
		const args = call.args.map((arg) => {
			if (arg.kind == 'ident' && params.includes(arg.name)) {
				const index = params.indexOf(arg.name);
				if (holeOrder[index] != -1)
					fail(`${arg.name} is used twice: each parameter fills one argument`, arg.loc);
				holeOrder[index] = holes++;
				return undefined;
			}
			return this.word(arg);
		});
		const unused = holeOrder.indexOf(-1);
		if (unused >= 0)
			fail(`parameter ${params[unused]} is not used`, decl.params[unused].loc);
		return {
			item: { kind: 'template', label: decl.name, opcode: command.opcode, args, packed: false, absolute: command.absolute },
			holeOrder,
		};
	}

	private checkArity(name: string, opcode: number, count: number, at: Location): void {
		const params = getOpcodeParams(this.format.family, opcode);
		if (params == null && count == 0)
			fail(`${name} takes at least one argument`, at);
		if (params == null && count > WORD_COUNT_MASK)
			fail(`${name} takes at most ${WORD_COUNT_MASK} arguments, got ${count}`, at);
		if (params != null && params.length != count)
			fail(`${name} takes ${params.length} arguments, got ${count}`, at);
	}

	private command(expr: Expr): Command {
		if (expr.kind != 'call')
			fail('a statement is a command or a call', expr.loc);
		const { callee, args } = expr;
		if (callee == RAW_CALL) {
			if (args.length != 1)
				fail(`${RAW_CALL} takes an address`, expr.loc);
			return { kind: 'call', target: this.word(args[0]) };
		}
		const command = findCommand(callee);
		if (command != null) {
			this.checkArity(callee, command.opcode, args.length, expr.loc);
			const packed = isOpcodePacked(command.opcode);
			return {
				kind: 'op',
				opcode: command.opcode,
				args: args.map((arg) => this.word(arg, packed ? 0xFF : 0xFFFF)),
				packed,
				absolute: command.absolute,
			};
		}
		const template = this.templates.get(callee);
		if (template != null) {
			if (args.length != template.holeOrder.length)
				fail(`${callee} takes ${template.holeOrder.length} arguments, got ${args.length}`, expr.loc);
			const ordered = new Array<number>(args.length);
			args.forEach((arg, i) => ordered[template.holeOrder[i]] = this.word(arg));
			return { kind: 'callTemplate', template: callee, args: ordered, packed: false, absolute: false };
		}
		const target = this.functions.get(callee);
		if (target != null) {
			if (args.length > 0)
				fail(`${callee} takes no arguments`, expr.loc);
			return { kind: 'call', target: callee };
		}
		fail(`unknown function ${callee}`, expr.loc);
	}

	private selector(expr: Expr): number {
		if (expr.kind != 'ident')
			fail('switch on a selector', expr.loc);
		const index = this.format.selectors.findIndex((selector, i) => i != 0 && toIdentifier(selector.name) == expr.name);
		if (index < 0)
			fail(`unknown selector ${expr.name}`, expr.loc);
		return index;
	}

	// <owner>_<n> for a switch that becomes a node of its own: the first n no function or constant takes
	private freeLabel(owner: string): string {
		for (let n = 1; ; n++) {
			const label = `${owner}_${n}`;
			if (!this.labels.has(label) && !this.reserved.has(label) && !this.constants.has(label))
				return label;
		}
	}

	// Commands of a statement list; switches become nodes of their own, placed after the function
	private statements(body: Stmt[], owner: string, outlined: NodeItem[]): Command[] {
		const commands: Command[] = [];
		for (const statement of body) {
			switch (statement.kind) {
				case 'expr':
					commands.push(this.command(statement.expr));
					break;
				case 'block':
					commands.push(...this.statements(statement.body, owner, outlined));
					break;
				case 'switch': {
					const label = this.freeLabel(owner);
					this.declareLabel(label, statement.loc);
					const node: NodeItem = { kind: 'node', label, selector: 0, branches: [] };
					outlined.push(node);
					this.switchNode(node, statement, label, outlined);
					commands.push({ kind: 'call', target: label });
					break;
				}
				default:
					fail(`${statement.kind} outside a switch`, statement.loc);
			}
		}
		return commands;
	}

	private switchNode(node: NodeItem, statement: Extract<Stmt, { kind: 'switch' }>, owner: string, outlined: NodeItem[]): void {
		node.selector = this.selector(statement.selector);
		const branches = new Map<number, Command[]>();
		let labels: { value: number; loc: Location }[] = [];
		let body: Stmt[] = [];
		const close = (at: Location) => {
			if (labels.length == 0)
				fail('statement before the first case', at);
			const commands = this.statements(body, owner, outlined);
			this.checkBranch(commands, labels[0].loc);
			for (const { value, loc } of labels) {
				if (branches.has(value))
					fail(`duplicate case ${value}`, loc);
				branches.set(value, commands);
			}
			labels = [];
			body = [];
		};
		for (const item of statement.body) {
			if (item.kind == 'case') {
				if (body.length > 0)
					fail('a case falls through from the one above: end it with break', item.loc);
				// The branch count is the last case value plus one
				labels.push({ value: this.word(item.value, WORD_COUNT_MASK - 1), loc: item.loc });
			} else if (item.kind == 'default') {
				fail('default has no bytecode form: list the cases', item.loc);
			} else if (item.kind == 'break') {
				close(item.loc);
			} else {
				body.push(item);
			}
		}
		if (labels.length > 0 || body.length > 0)
			fail('the last case must end with break', statement.loc);
		const count = Math.max(-1, ...branches.keys()) + 1;
		node.branches = Array.from({ length: count }, (_, value) => branches.get(value) ?? []);
	}

	// A branch header holds the command count and the length in words
	private checkBranch(commands: Command[], at: Location): void {
		if (commands.length > BRANCH_ITEMS_MAX)
			fail(`${commands.length} commands, a branch holds at most ${BRANCH_ITEMS_MAX}`, at);
		const lookup = createTemplateLookup([...this.templates.values()].map((template) => template.item));
		const length = commands.reduce((sum, command) => sum + getCommandSize(command, lookup), 1);
		if (length > BRANCH_LENGTH_MASK)
			fail(`${length} words, a branch holds at most ${BRANCH_LENGTH_MASK}`, at);
	}

	private functionItems(decl: FunctionDecl): Item[] {
		const body = decl.body;
		const node: NodeItem = { kind: 'node', label: decl.name, selector: 0, branches: [] };
		const outlined: NodeItem[] = [];
		const only = body.length == 1 ? body[0] : undefined;
		if (only?.kind == 'switch') {
			this.switchNode(node, only, decl.name, outlined);
		} else {
			node.branches = [this.statements(body, decl.name, outlined)];
			this.checkBranch(node.branches[0], decl.loc);
		}
		return [node, ...outlined];
	}

	compile(): Script {
		for (const decl of this.decls) {
			if (decl.kind == 'function') {
				checkFunction(decl);
				this.declareLabel(decl.name, decl.loc);
				this.functions.set(decl.name, decl);
			}
		}
		for (const decl of this.functions.values()) {
			if (decl.isInline)
				this.templates.set(decl.name, this.makeTemplate(decl));
		}

		for (const decl of this.decls) {
			if (decl.kind == 'variable' && decl.array) {
				if (decl.type.name != 'uint16_t' || !decl.type.isConst || decl.init == null)
					fail('data is const uint16_t name[] = { ... }', decl.loc);
				this.declareLabel(decl.name, decl.loc);
				this.items.push({ kind: 'data', label: decl.name, words: this.wordList(decl.init, this.arrayLength(decl.init)) });
			} else if (decl.kind == 'function') {
				if (decl.isInline) {
					this.items.push(this.templates.get(decl.name)!.item);
				} else {
					this.items.push(...this.functionItems(decl));
				}
			}
		}
		return { format: this.format, header: this.makeHeader(this.headerDecl), items: this.items };
	}
}

function checkFunction(decl: FunctionDecl): void {
	if (decl.isInline != decl.isStatic)
		fail('templates are static inline, script functions are neither', decl.loc);
	if (!decl.isInline && decl.params.length > 0)
		fail(`${decl.name} takes parameters: only a static inline template does`, decl.params[0].loc);
	for (const param of decl.params) {
		if (param.type.name != 'uint16_t')
			fail('template parameters are uint16_t', param.loc);
	}
}

export function compile(source: string): Script {
	return new Compiler(parseC(source)).compile();
}
