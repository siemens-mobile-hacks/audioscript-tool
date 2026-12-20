import { describe, expect, it } from 'vitest';
import { assemble } from '#src/asm/assemble.js';
import { decodeScript } from '#src/bytecode/decode.js';
import { encodeScript } from '#src/bytecode/encode.js';
import { compile } from '#src/lang/compile.js';
import { decompile } from '#src/lang/decompile.js';
import { loadSampleScripts } from '#tests/samples.js';

const HEADER = `HEADER({
	.version = 1,
	.hwid = { 0x28, 0x2E },
	.mask_rom = 0x0801,
	.scal = {
		{ .def = { 0x2000, 0x2000 }, .min = { 0x1000, 0x1000 }, .max = { 0x3000, 0x3000 } },
		{ .def = { 0x2000, 0x2000 }, .min = { 0x1000, 0x1000 }, .max = { 0x3000, 0x3000 } },
	},
	.open = entry_open,
	.format = { 2, 0x16, 1, 4 },
});
`;

describe('language', () => {
	const samples = loadSampleScripts();

	it('compiles C with constants, templates and switches anywhere', () => {
		const source = HEADER + `
#define SPEAKER ((uint8_t) 0x104)
enum { GAIN_LOUD = 0x02 };
static const uint16_t VOLUME = 0x4000;

void entry_open(void) {
	switch (Action) {
		case Action_PlaySpk:
		case Action_PlayBTSCO:
			ASetAmpG(SPEAKER, GAIN_LOUD | 0);
			helper();
			break;
		case Action_PlaySpWrd:
			break;
	}
}

void helper(void) {
	WaitMS(((uint16_t) -1 >> 15) * 25);
	set_volume(VOLUME, 7);
	switch (Volume) {
		case Volume_Step1:
			DConfJTabAbs(0x2001, 5);
			break;
	}
	NoCmd();
}

/* The parameters fill the holes in any order */
static inline void set_volume(uint16_t level, uint16_t channel) {
	DSetVol(channel, level, 0, 0);
}

const uint16_t table[] = { 1, 2, [4] = 3 };
`;
		const script = compile(source);
		expect(script.items.map((item) => item.label)).toEqual(['entry_open', 'helper', 'helper_1', 'set_volume', 'table']);
		expect(script.items[4]).toMatchObject({ kind: 'data', words: [1, 2, 0, 0, 3] });
		const main = script.items[0];
		expect(main.kind == 'node' && main.branches.map((branch) => branch.length)).toEqual([2, 0, 2, 0]);
		const helper = script.items[1];
		expect(helper.kind == 'node' && helper.branches[0]).toEqual([
			{ kind: 'op', opcode: 0x30, args: [25], packed: false, absolute: false },
			{ kind: 'callTemplate', template: 'set_volume', args: [7, 0x4000], packed: false, absolute: false },
			{ kind: 'call', target: 'helper_1' },
			{ kind: 'op', opcode: 0, args: [], packed: false, absolute: false },
		]);
		const text = decompile(decodeScript(encodeScript(script)));
		expect(text).toContain('switch (Action) {\n\t\tcase Action_PlaySpk:\n\t\tcase Action_PlayBTSCO:\n\t\t\tASetAmpG(0x04, 0x02);');
		expect(text).toContain('\t\tcase Action_PlaySpWrd:\n\t\t\tbreak;');
		expect(text).toContain('DConfJTabAbs(0x2001, 0x0005);');
		expect(encodeScript(compile(text))).toEqual(encodeScript(script));
	});

	it('decompiles raw entry points to addresses', () => {
		const script = compile(HEADER + 'void entry_open(void) {\n\tNoCmd();\n}\n');
		script.header.entries[1] = 0x1234;
		const text = decompile(script);
		expect(text).toMatch(/^HEADER\(\{\n/);
		expect(text).toContain('\t.close = 0x1234,\n');
		expect(compile(text)).toEqual(script);
	});

	it('takes constants in .format and keeps them apart from selector values', () => {
		const source = '#define FUN_CONF 4\n' + HEADER.replace('{ 2, 0x16, 1, 4 }', '{ 2, 0x16, 1, FUN_CONF }') +
			'void entry_open(void) {\n}\n';
		expect(compile(source).header.format).toEqual([2, 0x16, 1, 4]);
		expect(() => compile('#define Action_PlaySpk 1\n' + HEADER)).toThrow('1:9: Action_PlaySpk is a selector value');
	});

	it('names an outlined switch after its function without taking a name in use', () => {
		const script = compile(HEADER + `
void entry_open(void) {
	NoCmd();
	switch (Action) {
		case Action_PlaySpk:
			break;
	}
}

void entry_open_1(void) {
}
`);
		expect(script.items.map((item) => item.label)).toEqual(['entry_open', 'entry_open_2', 'entry_open_1']);
	});

	it('reports what the bytecode cannot hold where the source says it', () => {
		const error = (body: string) => () => compile(HEADER + body);
		expect(error('void entry_open(void) {\n\tswitch (Action) {\n\t\tcase 63:\n\t\t\tbreak;\n\t}\n}\n'))
			.toThrow('14:8: 63 is outside 0..62');
		expect(error(`void entry_open(void) {\n\tDConfJTab(${new Array(64).fill(1).join(', ')});\n}\n`))
			.toThrow('13:2: DConfJTab takes at most 63 arguments, got 64');
		expect(error(`void entry_open(void) {\n${'\tNoCmd();\n'.repeat(64)}}\n`))
			.toThrow('12:6: 64 commands, a branch holds at most 63');
		expect(error('void entry_open(void) {\n\tDConfJTab();\n}\n')).toThrow('13:2: DConfJTab takes at least one argument');
		expect(() => compile(HEADER.replace('\t.open = entry_open,\n', '\t.open = entry_open,\n\t.open = entry_open,\n') +
			'void entry_open(void) {\n}\n')).toThrow('10:10: .open is already set');
	});

	it('calls and names only nodes', () => {
		// A script built in assembly: an entry point and a call that name data
		const script = assemble([
			'.format 2, 0x16, 1, 4', '.version 1', '.hwid 1, 2', '.mask_rom 0x801', '.scal 0,0,0,0,0,0,0,0,0,0,0,0',
			'.extra 0', '.entry open, main', '.entry close, 0', '.entry add, 0', '.entry remove, 0',
			'.entry volume, 0', '.entry msg1642, 0',
			'main:', '\t.node Indep', '\t.case', '\t\tNoCmd',
			'table:', '\t.word 1, 2',
		].join('\n'));
		script.header.entries[1] = 'table';
		const main = script.items[0];
		if (main.kind == 'node')
			main.branches[0].push({ kind: 'call', target: 'table' });
		const text = decompile(script);
		expect(text).toContain('\t.close = 0x0020,');
		expect(text).toContain('\tCallSubC(0x0020); /* table */');
		expect(encodeScript(compile(text))).toEqual(encodeScript(script));
	});

	it('keeps encodings C cannot express as data', () => {
		const script = decodeScript(samples.find((sample) => sample.name == 'EL71')!.words);
		const node = script.items.find((item) => item.kind == 'node' && item.branches[0].some((c) => c.kind == 'op'))!;
		if (node.kind != 'node')
			throw new Error('no node');
		const command = node.branches[0].find((c) => c.kind == 'op')!;
		if (command.kind == 'op')
			command.packed = !command.packed;
		// A template call with the absolute bit: the node calls a template and stays data
		const caller = script.items.find((item) => item.kind == 'node' &&
			item.branches.some((branch) => branch.some((c) => c.kind == 'callTemplate')))!;
		if (caller.kind == 'node') {
			for (const c of caller.branches.flat()) {
				if (c.kind == 'callTemplate')
					c.absolute = true;
			}
		}
		const text = decompile(script);
		expect(text.match(/no C form for its encoding/g)).toHaveLength(2);
		expect(text).toContain('@abs CallFunT tpl_');
		expect(encodeScript(compile(text))).toEqual(encodeScript(script));
	});

	it('keeps a node whose selector has no name as data', () => {
		const script = compile(HEADER + 'void entry_open(void) {\n}\n');
		const node = script.items[0];
		if (node.kind == 'node') {
			node.selector = 40;
			node.branches = [[]];
		}
		const text = decompile(decodeScript(encodeScript(script)));
		expect(text).toContain('.open = 0x001B,');
		expect(text).toContain('.node 40');
		expect(encodeScript(compile(text))).toEqual(encodeScript(script));
	});

	it('reports errors with their position', () => {
		const error = (body: string) => () => compile(HEADER + body);
		expect(error('void entry_open(void) {\n\tFoo(1);\n}\n')).toThrow('13:2: unknown function Foo');
		expect(error('void entry_open(void) {\n\tASetAmpG(1);\n}\n')).toThrow('13:2: ASetAmpG takes 2 arguments, got 1');
		expect(error('void entry_open(void) {\n\tASetAmpG(1, 0x100);\n}\n')).toThrow('13:14: 256 is outside 0..255');
		expect(error('void entry_open(void) {\n\tswitch (Action) {\n\t\tcase Bogus:\n\t\t\tbreak;\n\t}\n}\n'))
			.toThrow('14:8: Bogus is not a constant');
		expect(error('void entry_open(void) {\n\tswitch (Action) {\n\t\tdefault:\n\t\t\tbreak;\n\t}\n}\n'))
			.toThrow('14:3: default has no bytecode form');
		expect(error('void entry_open(void) {\n\tswitch (Action) {\n\t\tcase 0:\n\t\t\tNoCmd();\n\t\tcase 1:\n\t\t\tbreak;\n\t}\n}\n'))
			.toThrow('16:3: a case falls through');
		expect(error('void ASetAmpG(void) {\n}\n')).toThrow('ASetAmpG is reserved');
		expect(() => compile('#include <stdint.h>\n')).toThrow('unsupported preprocessor directive #include');
		expect(error('void entry_open(void);\n')).toThrow("12:22: expected '{', got ';'");
		expect(error('void entry_open(void) {\n}\nvoid entry_open(void) {\n}\n')).toThrow('14:6: entry_open is already defined');
		expect(() => compile(HEADER.replace('\t.format = { 2, 0x16, 1, 4 },\n', '') + 'void entry_open(void) {\n}\n'))
			.toThrow('1:1: the header needs .format');
		expect(() => compile(HEADER.replace('{ 2, 0x16, 1, 4 }', '{ 2, 0x16, 3, 4 }') + 'void entry_open(void) {\n}\n'))
			.toThrow('10:12: .format { 2, 22, 3, 4 } matches no known format');
		expect(() => compile(HEADER + HEADER + 'void entry_open(void) {\n}\n')).toThrow('12:1: only one header');
		expect(() => compile('void entry_open(void) {\n}\n')).toThrow('1:1: missing the header: HEADER({ ... });');
	});
});
