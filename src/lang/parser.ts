import { SourceError } from '#src/SourceError.js';
import { Decl, Designator, Expr, Initializer, Param, Stmt, TypeName } from '#src/lang/ast.js';
import { CToken, CTokenType, Location, tokenizeC } from '#src/lang/cLexer.js';
import { HEADER } from '#src/lang/cModel.js';

// Binary operators by precedence, lowest first
const BINARY_LEVELS = [['|'], ['^'], ['&'], ['<<', '>>'], ['+', '-'], ['*', '/', '%']];
const UNARY = new Set(['-', '+', '~', '!']);
export const TYPE_NAMES = new Set(['void', 'uint8_t', 'uint16_t', 'uint32_t', 'int', 'unsigned']);

export class Parser {
	private position = 0;

	constructor(private readonly tokens: CToken[]) {
	}

	private peek(offset = 0): CToken {
		return this.tokens[Math.min(this.position + offset, this.tokens.length - 1)];
	}

	private next(): CToken {
		const token = this.peek();
		if (token.type != CTokenType.End)
			this.position++;
		return token;
	}

	private is(text: string, offset = 0): boolean {
		const token = this.peek(offset);
		return (token.type == CTokenType.Punct || token.type == CTokenType.Identifier) && token.text == text;
	}

	private accept(text: string): boolean {
		if (!this.is(text))
			return false;
		this.next();
		return true;
	}

	private expect(text: string): CToken {
		if (!this.is(text))
			throw this.error(`expected '${text}', got '${this.peek().text || 'end of file'}'`);
		return this.next();
	}

	private identifier(): CToken {
		const token = this.peek();
		if (token.type != CTokenType.Identifier)
			throw this.error(`expected an identifier, got '${token.text || 'end of file'}'`);
		return this.next();
	}

	error(message: string, at: Location = this.peek()): SourceError {
		return new SourceError(message, at.line, at.column);
	}

	private isTypeStart(): boolean {
		return this.is('const') || TYPE_NAMES.has(this.peek().text) && this.peek().type == CTokenType.Identifier;
	}

	private typeName(): TypeName {
		let isConst = this.accept('const');
		const token = this.identifier();
		if (!TYPE_NAMES.has(token.text))
			throw this.error(`unknown type ${token.text}`, token);
		const name = token.text;
		isConst = this.accept('const') || isConst;
		return { name, isConst };
	}

	// Expressions

	private primary(): Expr {
		const token = this.peek();
		if (token.type == CTokenType.Number) {
			this.next();
			return { kind: 'number', value: token.value, loc: token };
		}
		if (this.is('(')) {
			this.next();
			if (this.isTypeStart()) {
				const type = this.typeName();
				this.expect(')');
				return { kind: 'cast', type: type.name, operand: this.unary(), loc: token };
			}
			const expr = this.expression();
			this.expect(')');
			return expr;
		}
		if (token.type == CTokenType.Identifier) {
			this.next();
			if (this.accept('(')) {
				const args: Expr[] = [];
				if (!this.accept(')')) {
					do {
						args.push(this.expression());
					} while (this.accept(','));
					this.expect(')');
				}
				return { kind: 'call', callee: token.text, args, loc: token };
			}
			return { kind: 'ident', name: token.text, loc: token };
		}
		throw this.error(`expected an expression, got '${token.text || 'end of file'}'`);
	}

	private unary(): Expr {
		const token = this.peek();
		if (token.type == CTokenType.Punct && UNARY.has(token.text)) {
			this.next();
			return { kind: 'unary', op: token.text, operand: this.unary(), loc: token };
		}
		return this.primary();
	}

	private binary(level: number): Expr {
		if (level == BINARY_LEVELS.length)
			return this.unary();
		let left = this.binary(level + 1);
		for (;;) {
			const token = this.peek();
			if (token.type != CTokenType.Punct || !BINARY_LEVELS[level].includes(token.text))
				return left;
			this.next();
			left = { kind: 'binary', op: token.text, left, right: this.binary(level + 1), loc: token };
		}
	}

	expression(): Expr {
		return this.binary(0);
	}

	// Initializers

	private initializer(): Initializer {
		const token = this.peek();
		if (!this.accept('{'))
			return { kind: 'expr', expr: this.expression(), loc: token };
		const items: { designators: Designator[]; value: Initializer }[] = [];
		while (!this.accept('}')) {
			const designators: Designator[] = [];
			while (this.is('.') || this.is('[')) {
				const at = this.next();
				if (at.text == '.') {
					designators.push({ kind: 'field', name: this.identifier().text, loc: at });
				} else {
					designators.push({ kind: 'index', index: this.expression(), loc: at });
					this.expect(']');
				}
			}
			if (designators.length > 0)
				this.expect('=');
			items.push({ designators, value: this.initializer() });
			if (!this.accept(',')) {
				this.expect('}');
				break;
			}
		}
		return { kind: 'list', items, loc: token };
	}

	// Statements

	private statement(): Stmt {
		const token = this.peek();
		if (this.accept('switch')) {
			this.expect('(');
			const selector = this.expression();
			this.expect(')');
			this.expect('{');
			return { kind: 'switch', selector, body: this.block(), loc: token };
		}
		if (this.accept('case')) {
			const value = this.expression();
			this.expect(':');
			return { kind: 'case', value, loc: token };
		}
		if (this.accept('default')) {
			this.expect(':');
			return { kind: 'default', loc: token };
		}
		if (this.accept('break')) {
			this.expect(';');
			return { kind: 'break', loc: token };
		}
		if (this.accept('{'))
			return { kind: 'block', body: this.block(), loc: token };
		const expr = this.expression();
		this.expect(';');
		return { kind: 'expr', expr, loc: token };
	}

	// Statements up to the closing brace, which is consumed
	private block(): Stmt[] {
		const body: Stmt[] = [];
		while (!this.accept('}')) {
			if (this.peek().type == CTokenType.End)
				throw this.error(`expected '}'`);
			body.push(this.statement());
		}
		return body;
	}

	// Declarations

	private params(): Param[] {
		this.expect('(');
		const params: Param[] = [];
		if (this.accept(')'))
			return params;
		if (this.is('void') && this.is(')', 1)) {
			this.next();
			this.next();
			return params;
		}
		do {
			const type = this.typeName();
			const name = this.identifier();
			params.push({ type, name: name.text, loc: name });
		} while (this.accept(','));
		this.expect(')');
		return params;
	}

	private enumDeclaration(start: CToken): Decl {
		if (this.peek().type == CTokenType.Identifier && !this.is('{'))
			this.next();
		this.expect('{');
		const members: { name: string; value?: Expr; loc: Location }[] = [];
		while (!this.accept('}')) {
			const name = this.identifier();
			const value = this.accept('=') ? this.expression() : undefined;
			members.push({ name: name.text, value, loc: name });
			if (!this.accept(',')) {
				this.expect('}');
				break;
			}
		}
		this.expect(';');
		return { kind: 'enum', members, loc: start };
	}

	// Only object-like #define
	private directive(token: CToken): Decl {
		if (token.text != 'define')
			throw this.error(`unsupported preprocessor directive #${token.text}`, token);
		const tokens = token.directive!;
		const name = tokens[1];
		if (name?.type != CTokenType.Identifier)
			throw this.error('expected a macro name', token);
		const body = tokens.slice(2);
		if (body[0]?.text == '(' && body[0].column == name.column + name.text.length)
			throw this.error('only object-like macros are supported', name);
		if (body.length == 0)
			throw this.error(`macro ${name.text} has no value`, name);
		const parser = new Parser([...body, { ...token, type: CTokenType.End, text: '' }]);
		const value = parser.expression();
		if (parser.peek().type != CTokenType.End)
			throw parser.error('a macro must be one constant expression');
		return { kind: 'define', name: name.text, value, loc: name };
	}

	private declaration(): Decl {
		const start = this.peek();
		if (start.type == CTokenType.Directive) {
			this.next();
			return this.directive(start);
		}
		if (this.accept('enum'))
			return this.enumDeclaration(start);
		if (this.is(HEADER) && this.is('(', 1)) {
			this.next();
			this.next();
			const init = this.initializer();
			this.expect(')');
			this.expect(';');
			return { kind: 'header', init, loc: start };
		}
		const isStatic = this.accept('static');
		const isInline = this.accept('inline');
		const type = this.typeName();
		const name = this.identifier();
		if (this.is('(')) {
			if (type.name != 'void')
				throw this.error('functions return void', start);
			const params = this.params();
			this.expect('{');
			return { kind: 'function', isStatic, isInline, name: name.text, params, body: this.block(), loc: name };
		}
		if (isInline)
			throw this.error('inline applies to functions', start);
		let array = false;
		if (this.accept('[')) {
			this.expect(']');
			array = true;
		}
		const init = this.accept('=') ? this.initializer() : undefined;
		this.expect(';');
		return { kind: 'variable', isStatic, type, name: name.text, array, init, loc: name };
	}

	translationUnit(): Decl[] {
		const decls: Decl[] = [];
		while (this.peek().type != CTokenType.End)
			decls.push(this.declaration());
		return decls;
	}
}

export function parseC(source: string): Decl[] {
	return new Parser(tokenizeC(source)).translationUnit();
}
