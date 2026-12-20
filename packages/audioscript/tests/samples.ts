import { readdirSync, readFileSync } from 'node:fs';

const SCRIPTS_DIR = new URL('scripts/', import.meta.url);

export interface SampleScript {
	name: string;
	data: Uint8Array;
}

export function loadSampleScripts(): SampleScript[] {
	return readdirSync(SCRIPTS_DIR)
		.filter((file) => file.endsWith('.bin'))
		.sort()
		.map((file) => ({
			name: file.replace(/\.bin$/, ''),
			data: new Uint8Array(readFileSync(new URL(file, SCRIPTS_DIR))),
		}));
}
