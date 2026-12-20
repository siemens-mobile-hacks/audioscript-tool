import { SourceError } from '#src/SourceError.js';

export enum CTokenType {
	Identifier = 'identifier',
	Number = 'number',
	Punct = 'punct',
	// A preprocessor line; its tokens follow in `directive`
	Directive = 'directive',
	End = 'end',
}

export interface Location {
	line: number;
	column: number;
}

export interface CToken extends Location {
	type: CTokenType;
	text: string;
	value: number;
	directive?: CToken[];
}

const PUNCTUATORS = ['<<', '>>', '(', ')', '{', '}', '[', ']', ',', ';', ':', '=', '.', '|', '&', '^',
	'~', '+', '-', '*', '/', '%', '<', '>', '!', '?'].sort((a, b) => b.length - a.length);

function parseNumber(text: string): number | undefined {
	const body = text.replace(/[uUlL]+$/, '');
	if (/^0[xX][0-9A-Fa-f]+$/.test(body))
		return Number.parseInt(body.slice(2), 16);
	if (/^0[bB][01]+$/.test(body))
		return Number.parseInt(body.slice(2), 2);
	if (/^0[0-7]*$/.test(body))
		return Number.parseInt(body, 8);
	if (/^[1-9][0-9]*$/.test(body))
		return Number(body);
	return undefined;
}

class Lexer {
	private position = 0;
	private line = 1;
	private lineStart = 0;

	constructor(private readonly source: string) {
	}

	private error(message: string, start = this.position): SourceError {
		return new SourceError(message, this.line, start - this.lineStart + 1);
	}

	private token(type: CTokenType, text: string, start: number, value = 0): CToken {
		return { type, text, value, line: this.line, column: start - this.lineStart + 1 };
	}

	private skipSpace(stopAtNewline: boolean): void {
		const source = this.source;
		while (this.position < source.length) {
			const char = source[this.position];
			if (char == '\n') {
				if (stopAtNewline)
					return;
				this.position++;
				this.line++;
				this.lineStart = this.position;
			} else if (char == ' ' || char == '\t' || char == '\r') {
				this.position++;
			} else if (source.startsWith('\\\n', this.position)) {
				this.position += 2;
				this.line++;
				this.lineStart = this.position;
			} else if (source.startsWith('//', this.position)) {
				while (this.position < source.length && source[this.position] != '\n')
					this.position++;
			} else if (source.startsWith('/*', this.position)) {
				const end = source.indexOf('*/', this.position + 2);
				if (end < 0)
					throw this.error('unterminated comment');
				for (let i = this.position; i < end; i++) {
					if (source[i] == '\n') {
						this.line++;
						this.lineStart = i + 1;
					}
				}
				this.position = end + 2;
			} else {
				return;
			}
		}
	}

	private next(): CToken {
		const source = this.source;
		const start = this.position;
		const rest = source.slice(start);
		const char = source[start];
		if (/[A-Za-z_]/.test(char)) {
			const text = /^[A-Za-z_][A-Za-z0-9_]*/.exec(rest)![0];
			this.position += text.length;
			return this.token(CTokenType.Identifier, text, start);
		}
		if (/[0-9]/.test(char)) {
			const text = /^[0-9][0-9A-Za-z_]*/.exec(rest)![0];
			const value = parseNumber(text);
			if (value == null)
				throw this.error(`invalid number ${text}`);
			this.position += text.length;
			return this.token(CTokenType.Number, text, start, value);
		}
		const punct = PUNCTUATORS.find((candidate) => rest.startsWith(candidate));
		if (punct == null)
			throw this.error(`unexpected '${char}'`);
		this.position += punct.length;
		return this.token(CTokenType.Punct, punct, start);
	}

	private directive(): CToken {
		const start = this.position;
		const hash = this.token(CTokenType.Directive, '', start);
		this.position++;
		const tokens: CToken[] = [];
		for (;;) {
			this.skipSpace(true);
			if (this.position >= this.source.length || this.source[this.position] == '\n')
				break;
			tokens.push(this.next());
		}
		hash.text = tokens[0]?.text ?? '';
		hash.directive = tokens;
		return hash;
	}

	tokenize(): CToken[] {
		const tokens: CToken[] = [];
		for (;;) {
			this.skipSpace(false);
			if (this.position >= this.source.length)
				break;
			const atLineStart = this.source.slice(this.lineStart, this.position).trim() == '';
			tokens.push(this.source[this.position] == '#' && atLineStart ? this.directive() : this.next());
		}
		tokens.push(this.token(CTokenType.End, '', this.position));
		return tokens;
	}
}

export function tokenizeC(source: string): CToken[] {
	return new Lexer(source).tokenize();
}
