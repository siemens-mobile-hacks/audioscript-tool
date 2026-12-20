// Command word: opcode << 9 | packed << 7 | absolute << 6 | count
export const WORD_OPCODE_SHIFT = 9;
export const WORD_PACKED = 0x80;
export const WORD_ABSOLUTE = 0x40;
export const WORD_COUNT_MASK = 0x3F;

// Branch header: items << 10 | length including the header
export const BRANCH_ITEMS_SHIFT = 10;
export const BRANCH_ITEMS_MAX = 0xFFFF >> BRANCH_ITEMS_SHIFT;
export const BRANCH_LENGTH_MASK = 0x3FF;

export function wordsFromBytes(data: Uint8Array): Uint16Array {
	const words = new Uint16Array(data.length >> 1);
	const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
	for (let i = 0; i < words.length; i++)
		words[i] = view.getUint16(i * 2, true);
	return words;
}

export function bytesFromWords(words: ArrayLike<number>): Uint8Array {
	const data = new Uint8Array(words.length * 2);
	const view = new DataView(data.buffer);
	for (let i = 0; i < words.length; i++)
		view.setUint16(i * 2, words[i], true);
	return data;
}

export function formatHex(value: number, digits = 4): string {
	return `0x${value.toString(16).toUpperCase().padStart(digits, '0')}`;
}
