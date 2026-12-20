import { readdirSync, readFileSync } from 'node:fs';
import { wordsFromBytes } from '#src/bytecode/words.js';

const SCRIPTS_DIR = new URL('scripts/', import.meta.url);

export interface SampleScript {
	name: string;
	words: Uint16Array;
}

export function loadSampleScripts(): SampleScript[] {
	return readdirSync(SCRIPTS_DIR)
		.filter((file) => file.endsWith('.bin'))
		.sort()
		.map((file) => ({
			name: file.replace(/\.bin$/, ''),
			words: wordsFromBytes(readFileSync(new URL(file, SCRIPTS_DIR))),
		}));
}
