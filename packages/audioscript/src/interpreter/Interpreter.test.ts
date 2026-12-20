import { describe, expect, it } from 'vitest';
import { assemble } from '#src/asm/assemble.js';
import { encodeScript } from '#src/bytecode/encode.js';
import { Opcode } from '#src/format/opcodes.js';
import { Interpreter, TraceEvent } from '#src/interpreter/Interpreter.js';
import { loadSampleScripts } from '#tests/samples.js';

const PMB8876_HEADER = [
	'.format 2, 0x16, 1, 4', '.version 1', '.hwid 1, 2', '.mask_rom 0x801',
	'.scal 0x2000, 0x2001, 0x1000, 0x1000, 0x3000, 0x3000, 0x2100, 0x2101, 0x1000, 0x1000, 0x3000, 0x3000',
	'.extra 0',
	'.entry open, main', '.entry close, 0', '.entry add, 0', '.entry remove, 0', '.entry volume, 0', '.entry msg1642, 0',
];

const PMB8875_1HWID_HEADER = [
	'.format 3, 0x1A, 3, 8', '.version 1', '.hwid 6', '.mask_rom 0x602', '.scal 0,0,0,0,0,0,0,0,0,0,0,0',
	'.entry open, main', '.entry close, 0', '.entry word15, 0',
];

const PMB8875_HEADER = [
	'.format 3, 0x21, 3, 0xA', '.version 1', '.hwid 1, 2', '.mask_rom 0x602', '.scal 0,0,0,0,0,0,0,0,0,0,0,0',
	'.entry open, main', '.entry close, 0', '.entry volume, 0', '.entry word17, 0', '.entry word18, 0',
];

function build(body: string[], header = PMB8876_HEADER): Uint8Array {
	return encodeScript(assemble([...header, ...body].join('\n')));
}

function run(words: Uint8Array, selectors = {}, calibration?: number[], entry = 'open') {
	const events: TraceEvent[] = [];
	const interpreter = new Interpreter(words, { autoResume: true, trace: (event) => events.push(event) });
	const status = interpreter.run(entry, { selectors, calibration });
	return { status, interpreter, events, commands: interpreter.commands.map((c) => [c.opcode, ...c.args]) };
}

describe('Interpreter', () => {
	const samples = new Map(loadSampleScripts().map((sample) => [sample.name, sample.data]));
	const media = { Format: 'PCM0', MMiOpt: 'StdHdsfre', WiredAcc: 'HsetSt', Volume: 15, SMVoice: 'Freq44',
		SampleChn: 'Stereo', ASP: 'ASP_OFF' };

	it('gives the EL71 media gain codes', () => {
		const gain = (action: string) => run(samples.get('EL71')!, { ...media, Action: action }).commands
			.filter((command) => command[0] == Opcode.ASetAmpG);
		expect(gain('PlaySpk')).toEqual([[Opcode.ASetAmpG, 4, 0x02]]);
		expect(gain('PlayWired')).toEqual([[Opcode.ASetAmpG, 7, 0x11]]);
	});

	it('follows selectors and subroutine calls', () => {
		const words = build([
			'main:', '\t.node Action',
			'\t.case', '\t\tASetAmpG 1, 1',
			'\t.case', '\t\tCallSubC sub', '\t\tASetAmpG 2, 3',
			'sub:', '\t.node Indep', '\t.case', '\t\tAMonoCtrl 4',
		]);
		expect(run(words, { Action: 'PlaySpk' }).commands).toEqual([[Opcode.ASetAmpG, 1, 1]]);
		expect(run(words, { Action: 1 }).commands).toEqual([[Opcode.AMonoCtrl, 4], [Opcode.ASetAmpG, 2, 3]]);
	});

	it('counts NoCmd without moving to the next word', () => {
		const words = build(['main:', '\t.node Indep', '\t.case', '\t\tNoCmd', '\t\tASetAmpG 1, 1']);
		expect(run(words).commands).toEqual([]);
	});

	it('rejects only selector values above the branch count', () => {
		const words = build([
			'main:', '\t.node Action', '\t.case', '\t\tASetAmpG 1, 1',
			'after:', '\t.node Indep', '\t.case', '\t\tAMonoCtrl 4',
		]);
		// Value 1 of one branch reads the word after the branch as a branch header
		expect(run(words, { Action: 1 }).status).toBe('end');
		expect(run(words, { Action: 2 }).status).toBe('error');
	});

	it('expands templates', () => {
		const words = build([
			'main:', '\t.node Indep', '\t.case', '\t\tCallFunT tpl, 7, 9',
			'tpl:', '\t.template DSetVol, _, 0x1111, _, 0x2222',
		]);
		expect(run(words).commands).toEqual([[Opcode.DSetVol, 7, 0x1111, 9, 0x2222]]);
	});

	it('relocates DConfJTab entries per group, bank and absolute flag', () => {
		const words = build([
			'main:', '\t.node Indep', '\t.case',
			'\t\tDConfJTab 0x2001, 5', '\t\tDConfJTab 0x2002', '\t\t@abs DConfJTab 0x2003, 6',
			'\t\tJTabBank 1', '\t\tDConfJTab 0x4004', '\t\tJTabBank 0', '\t\tJTabReset 0x0010', '\t\tDConfJTab 0x2005',
		]);
		expect(run(words).commands).toEqual([
			[Opcode.DConfJTab, 2, 0x2001, 5],
			[Opcode.DConfJTab, 1, 0x2102],
			[Opcode.DConfJTab, 0xFFFE, 0x2003, 6],
			[Opcode.JTabBank, 1],
			[Opcode.DConfJTab, 1, 0x4084],
			[Opcode.JTabBank, 0],
			[Opcode.DConfJTab, 1, 0x0010],
			[Opcode.DConfJTab, 1, 0x2005],
		]);
	});

	it('takes DSetScal from the calibration within the header limits', () => {
		const words = build([
			'main:', '\t.node Indep', '\t.case', '\t\tDSetScal 0', '\t\tDSetScal 0', '\t\tDSetScal 1',
		]);
		expect(run(words).commands.slice(0, 1)).toEqual([[Opcode.DSetScal, 0x2000, 0x2001]]);
		const calibrated = run(words, {}, [0x2500, 0x4000, 0x2600, 0x2700]).commands;
		expect(calibrated[0]).toEqual([Opcode.DSetScal, 0x2500, 0x2001]);
		// Set 1 checks words 2-3 of the argument buffer, as the firmware does
		expect(calibrated[2]).toEqual([Opcode.DSetScal, 0x2600, 0x2700]);
	});

	it('suspends on WaitMS and resumes after it', () => {
		const words = build(['main:', '\t.node Indep', '\t.case', '\t\tWaitMS 25', '\t\tAMonoCtrl 1']);
		const interpreter = new Interpreter(words);
		expect(interpreter.run('open')).toBe('suspended');
		expect(interpreter.commands.map((c) => c.opcode)).toEqual([Opcode.WaitMS]);
		expect(interpreter.resume()).toBe('end');
		expect(interpreter.commands.map((c) => c.opcode)).toEqual([Opcode.WaitMS, Opcode.AMonoCtrl]);
	});

	it('stops on Exit on PMB8876 and goes on on PMB8875', () => {
		const body = ['main:', '\t.node Indep', '\t.case', '\t\tExit 3', '\t\tAMonoCtrl 1'];
		expect(run(build(body)).status).toBe('exit');
		const pmb8875 = run(build(body, PMB8875_HEADER));
		expect(pmb8875.status).toBe('end');
		expect(pmb8875.commands).toEqual([[Opcode.Exit, 3], [Opcode.AMonoCtrl, 1]]);
	});

	it('rejects selector values out of range and resume without a suspension', () => {
		const words = build(['main:', '\t.node Indep', '\t.case', '\t\tAMonoCtrl 1']);
		const interpreter = new Interpreter(words);
		expect(() => interpreter.run('open', { selectors: { Volume: 256 } })).toThrow('out of range');
		expect(interpreter.run('open')).toBe('end');
		expect(() => interpreter.resume()).toThrow('resume of a end run');
	});

	it('reruns the volume node on the volume message where there is no volume entry', () => {
		// Selector 14 is a volume selector on PMB8875
		const words = build(['main:', '\t.node 14', '\t.case', '\t\tAMonoCtrl 1'], PMB8875_1HWID_HEADER);
		const interpreter = new Interpreter(words);
		expect(interpreter.runVolume()).toBe('end');
		expect(interpreter.commands).toEqual([]);
		interpreter.run('open');
		expect(interpreter.runVolume()).toBe('end');
		expect(interpreter.commands.map((command) => command.opcode)).toEqual([Opcode.AMonoCtrl, Opcode.AMonoCtrl]);
	});

	it('takes selectors and values by their firmware names and as identifiers', () => {
		// Record BT is the ninth Action value
		const words = build(['main:', '\t.node Action', ...new Array(9).fill(['\t.case', '\t\tNoCmd']).flat()]);
		const interpreter = new Interpreter(words);
		expect(interpreter.run('open', { selectors: { '3DAudio': '3DSet1', _3DAudio: '_3DSet1', Action: 'Record BT' } })).toBe('end');
		expect(() => interpreter.run('word17')).toThrow('the script has no entry word17');
	});
});
