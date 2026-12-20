import { PMB8875_SELECTORS, PMB8876_SELECTORS, Selector } from '#src/format/selectors.js';

export enum ScriptFormatId {
	PMB8876 = 'PMB8876',
	PMB8875 = 'PMB8875',
	PMB8875_SESSION = 'PMB8875_SESSION',
	PMB8875_1HWID = 'PMB8875_1HWID',
}

// Formats of one family share selectors and commands
export enum ScriptFamily {
	PMB8876 = 'PMB8876',
	PMB8875 = 'PMB8875',
}

export interface EntrySlot {
	name: string;
	index: number;
}

export interface ScriptFormat {
	id: ScriptFormatId;
	family: ScriptFamily;
	hwidCount: number;
	headerWords: number;
	entries: EntrySlot[];
	// Where the format words are and the values that select this layout
	formatIndex: number;
	formatWords: FormatWords;
	selectors: Selector[];
	// Counters cleared by JTabReset
	jtabCounters: number;
	// DConfJTab honours the absolute flag and JTabBank sets the DSP table bank
	hasJTabBank: boolean;
}

// The format words: config versions that the firmware checks when it selects the script (CX75v25
// audio_routing_select_script 0xA08D8FD4): DSPConf, a word it does not check, ASICConf, FunConf
export interface FormatWords {
	dspConf: number;
	asicConf: number[];
	funConf: number;
}

export const SCAL_WORDS = 12;
export const FORMAT_WORDS = 4;

// Entry points: the firmware messages that run them (EL71 audio_routing_source_start/stop)
const PMB8876_FORMAT: ScriptFormat = {
	id: ScriptFormatId.PMB8876,
	family: ScriptFamily.PMB8876,
	hwidCount: 2,
	headerWords: 0x1B,
	entries: [
		{ name: 'open', index: 0x10 },
		{ name: 'close', index: 0x11 },
		{ name: 'add', index: 0x12 },
		{ name: 'remove', index: 0x13 },
		{ name: 'volume', index: 0x14 },
		{ name: 'msg1642', index: 0x19 },
	],
	formatIndex: 0x15,
	formatWords: { dspConf: 2, asicConf: [1, 2], funConf: 4 },
	selectors: PMB8876_SELECTORS,
	jtabCounters: 6,
	hasJTabBank: true,
};

// Entry points the firmware accepts: S65v58 0xA12886CC, CF75v23 0xA087CE6C; the messages that run word17 and word18
// differ between models and their meaning is unknown
const PMB8875_FORMAT: ScriptFormat = {
	id: ScriptFormatId.PMB8875,
	family: ScriptFamily.PMB8875,
	hwidCount: 2,
	headerWords: 0x19,
	entries: [
		{ name: 'open', index: 0x10 },
		{ name: 'close', index: 0x11 },
		{ name: 'volume', index: 0x12 },
		{ name: 'word17', index: 0x17 },
		{ name: 'word18', index: 0x18 },
	],
	formatIndex: 0x13,
	formatWords: { dspConf: 3, asicConf: [3], funConf: 0xA },
	selectors: PMB8875_SELECTORS,
	jtabCounters: 5,
	hasJTabBank: false,
};

// CX75 and M75: one more entry point (CX75v25 0xA08D91D4) and the audio session executor
const PMB8875_SESSION_FORMAT: ScriptFormat = {
	...PMB8875_FORMAT,
	id: ScriptFormatId.PMB8875_SESSION,
	headerWords: 0x1A,
	entries: [...PMB8875_FORMAT.entries, { name: 'word19', index: 0x19 }],
	formatWords: { dspConf: 3, asicConf: [3], funConf: 5 },
};

const PMB8875_1HWID_FORMAT: ScriptFormat = {
	id: ScriptFormatId.PMB8875_1HWID,
	family: ScriptFamily.PMB8875,
	hwidCount: 1,
	headerWords: 0x16,
	// S66v34 audio_routing_get_entry 0xA1021E34
	entries: [
		{ name: 'open', index: 0x0F },
		{ name: 'close', index: 0x10 },
		{ name: 'word15', index: 0x15 },
	],
	formatIndex: 0x11,
	formatWords: { dspConf: 3, asicConf: [3], funConf: 8 },
	selectors: PMB8875_SELECTORS,
	jtabCounters: 5,
	hasJTabBank: false,
};

export const SCRIPT_FORMATS = [PMB8876_FORMAT, PMB8875_FORMAT, PMB8875_SESSION_FORMAT, PMB8875_1HWID_FORMAT];

export const HEADER_WORDS_MAX = Math.max(...SCRIPT_FORMATS.map((format) => format.headerWords));

export function isFormat(format: ScriptFormat, words: ArrayLike<number>): boolean {
	const { dspConf, asicConf, funConf } = format.formatWords;
	return words[0] == dspConf && asicConf.includes(words[2]) && words[3] == funConf;
}

// The layout that the format words select
export function findScriptFormat(words: ArrayLike<number>): ScriptFormat | undefined {
	return SCRIPT_FORMATS.find((format) => isFormat(format, words));
}

export function getFormatWords(format: ScriptFormat, words: ArrayLike<number>): number[] {
	return Array.from({ length: FORMAT_WORDS }, (_, i) => words[format.formatIndex + i]);
}

// Each layout keeps the format words at its own place
export function detectScriptFormat(words: ArrayLike<number>): ScriptFormat | undefined {
	return SCRIPT_FORMATS.find((format) => words.length >= format.headerWords && isFormat(format, getFormatWords(format, words)));
}

export function getMaskRomIndex(format: ScriptFormat): number {
	return 1 + format.hwidCount;
}

export function getScalIndex(format: ScriptFormat): number {
	return 2 + format.hwidCount;
}

export function findEntrySlot(format: ScriptFormat, name: string): EntrySlot | undefined {
	return format.entries.find((entry) => entry.name == name);
}

// Header words that are neither fields, format words nor entry points, in index order
export function getExtraHeaderIndexes(format: ScriptFormat): number[] {
	const indexes: number[] = [];
	for (let index = getScalIndex(format) + SCAL_WORDS; index < format.headerWords; index++) {
		const isFormat = index >= format.formatIndex && index < format.formatIndex + FORMAT_WORDS;
		if (!isFormat && !format.entries.some((entry) => entry.index == index))
			indexes.push(index);
	}
	return indexes;
}
