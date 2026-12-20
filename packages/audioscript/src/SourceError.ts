export class SourceError extends Error {
	constructor(message: string, readonly line: number, readonly column: number) {
		super(`${line}:${column}: ${message}`);
	}
}
