import { SourceError } from '#src/SourceError.js';

export enum TokenType {
	Identifier = 'identifier',
	Directive = 'directive',
	Attribute = 'attribute',
	Number = 'number',
	Punct = 'punct',
	Newline = 'newline',
	End = 'end',
}

export interface Token {
	type: TokenType;
	text: string;
	value: number;
	line: number;
	column: number;
}

const PUNCTUATION = ',:_-';

// Assembly tokens: ';' starts a comment and newlines are tokens
export function tokenize(source: string): Token[] {
	const tokens: Token[] = [];
	let position = 0;
	let line = 1;
	let lineStart = 0;

	const push = (type: TokenType, text: string, start: number, value = 0) =>
		tokens.push({ type, text, value, line, column: start - lineStart + 1 });

	while (position < source.length) {
		const char = source[position];
		const start = position;
		if (char == '\n') {
			push(TokenType.Newline, '\n', start);
			position++;
			line++;
			lineStart = position;
		} else if (char == ' ' || char == '\t' || char == '\r') {
			position++;
		} else if (char == ';') {
			while (position < source.length && source[position] != '\n')
				position++;
		} else if (/[0-9]/.test(char)) {
			const match = /^(0[xX][0-9A-Fa-f]+|0[bB][01]+|[0-9]+)/.exec(source.slice(position))!;
			const text = match[0];
			if (/[A-Za-z0-9_]/.test(source[position + text.length] ?? ''))
				throw new SourceError('invalid number', line, start - lineStart + 1);
			const value = /^0[bB]/.test(text) ? Number.parseInt(text.slice(2), 2) : Number(text);
			push(TokenType.Number, text, start, value);
			position += text.length;
		} else if (/[A-Za-z_.@]/.test(char)) {
			const match = /^[.@]?[A-Za-z_][A-Za-z0-9_]*/.exec(source.slice(position));
			if (match == null)
				throw new SourceError(`unexpected '${char}'`, line, start - lineStart + 1);
			const text = match[0];
			if (text == '_') {
				push(TokenType.Punct, '_', start);
			} else if (char == '.') {
				push(TokenType.Directive, text.slice(1), start);
			} else if (char == '@') {
				push(TokenType.Attribute, text.slice(1), start);
			} else {
				push(TokenType.Identifier, text, start);
			}
			position += text.length;
		} else if (PUNCTUATION.includes(char)) {
			push(TokenType.Punct, char, start);
			position++;
		} else {
			throw new SourceError(`unexpected '${char}'`, line, start - lineStart + 1);
		}
	}
	push(TokenType.End, '', position);
	return tokens;
}

export class TokenStream {
	private position = 0;

	constructor(private readonly tokens: Token[]) {
	}

	peek(offset = 0): Token {
		return this.tokens[Math.min(this.position + offset, this.tokens.length - 1)];
	}

	next(): Token {
		const token = this.peek();
		if (token.type != TokenType.End)
			this.position++;
		return token;
	}

	is(type: TokenType, text?: string): boolean {
		const token = this.peek();
		return token.type == type && (text == null || token.text == text);
	}

	accept(type: TokenType, text?: string): Token | undefined {
		return this.is(type, text) ? this.next() : undefined;
	}

	expect(type: TokenType, text?: string): Token {
		const token = this.peek();
		if (!this.is(type, text))
			throw this.error(`expected ${text != null ? `'${text}'` : type}, got '${token.text || token.type}'`);
		return this.next();
	}

	expectNumber(): number {
		const negative = this.accept(TokenType.Punct, '-') != null;
		const value = this.expect(TokenType.Number).value;
		return negative ? -value : value;
	}

	error(message: string, token = this.peek()): SourceError {
		return new SourceError(message, token.line, token.column);
	}
}
