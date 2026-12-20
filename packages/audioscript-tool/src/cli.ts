#!/usr/bin/env node
import { readFileSync, writeFileSync } from 'node:fs';
import { Command, InvalidArgumentError, Option } from 'commander';
import {
	assemble,
	compile,
	decodeScript,
	decompile,
	disassemble,
	encodeScript,
	extractScript,
	findScripts,
	formatTraceEvent,
	type FoundScript,
	Interpreter,
	type SelectorValues,
} from '@sie-js/audioscript';

// Where a command takes its script from: a raw script, or a fullflash and the script in it
interface ScriptOptions {
	input?: string;
	fullflash?: string;
	offset?: number;
	hwid?: number;
}

interface OutputOptions {
	output?: string;
}

const NUMBER = /^(0x[0-9a-f]+|[0-9]+)$/i;

function parseNumber(text: string): number {
	if (!NUMBER.test(text))
		throw new InvalidArgumentError('expected a number, 0x for hex');
	return Number(text);
}

// A number, or a name the library resolves
function parseNumberOrName(text: string): number | string {
	return NUMBER.test(text) ? Number(text) : text;
}

function parseCalibration(text: string): number[] {
	return text.split(',').map(parseNumber);
}

function collect(value: string, previous: string[]): string[] {
	return [...previous, value];
}

function formatHex(value: number, digits = 4): string {
	return `0x${value.toString(16).toUpperCase().padStart(digits, '0')}`;
}

function formatWords(words: number[]): string {
	return words.map((word) => formatHex(word)).join('/');
}

function describeScript(script: FoundScript): string {
	return `${formatHex(script.address, 8)} ${script.format.family} format ${formatWords(script.formatWords)} ` +
		`version ${formatHex(script.version)} hwid ${formatWords(script.hwids)} mask ROM ${formatHex(script.maskRom)} ` +
		`${formatHex(script.wordCount)} words${script.sizeFromTable ? '' : ' (walked)'}`;
}

function selectScript(command: Command, flash: Uint8Array, options: ScriptOptions): FoundScript {
	const { offset, hwid } = options;
	let scripts = findScripts(flash);
	if (offset != null)
		scripts = scripts.filter((script) => script.offset == offset || script.address == offset);
	if (hwid != null)
		scripts = scripts.filter((script) => script.hwids.includes(hwid));
	if (scripts.length != 1)
		command.error(`${scripts.length} scripts match, select one with --offset or --hwid`);
	return scripts[0];
}

function loadScript(command: Command, options: ScriptOptions): Uint8Array {
	if (options.input != null)
		return readFileSync(options.input);
	if (options.fullflash != null) {
		const flash = readFileSync(options.fullflash);
		return extractScript(flash, selectScript(command, flash, options));
	}
	command.error('give the script with --input, or a fullflash with --fullflash');
}

function output(text: string | Uint8Array, options: OutputOptions): void {
	if (options.output != null) {
		writeFileSync(options.output, text);
	} else {
		process.stdout.write(text);
	}
}

function parseSelectors(assignments: string[]): SelectorValues {
	const selectors: SelectorValues = {};
	for (const assignment of assignments) {
		const match = /^([^=]+)=(.+)$/.exec(assignment);
		if (match == null)
			throw new Error(`expected Selector=Value, got ${assignment}`);
		selectors[match[1]] = parseNumberOrName(match[2]);
	}
	return selectors;
}

function scriptSelection(command: Command): Command {
	return command
		.option('--offset <number>', 'the script at this offset or address in the fullflash', parseNumber)
		.option('--hwid <number>', 'the script for this HWID in the fullflash', parseNumber);
}

function scriptInput(command: Command): Command {
	return scriptSelection(command
		.addOption(new Option('-i, --input <file>', 'raw script').conflicts('fullflash'))
		.option('-f, --fullflash <file>', 'fullflash that holds the script'));
}

// Errors of the scripts and sources themselves, unlike command line errors, need no usage
function action<T>(handler: (options: T, command: Command) => void): (options: T, command: Command) => void {
	return (options, command) => {
		try {
			handler(options, command);
		} catch (error) {
			if (!(error instanceof Error))
				throw error;
			console.error(`error: ${error.message}`);
			process.exitCode = 1;
		}
	};
}

const { version } = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));

const program = new Command()
	.name('audioscript-tool')
	.version(version, '-v, --version')
	.description('Decompile, compile, assemble, disassemble and run the audio routing scripts of Siemens phones.')
	.showHelpAfterError()
	.showSuggestionAfterError();

program.command('list')
	.description('list the audio scripts of a fullflash')
	.requiredOption('-f, --fullflash <file>', 'fullflash')
	.action(action((options: { fullflash: string }) => {
		for (const script of findScripts(readFileSync(options.fullflash)))
			console.log(describeScript(script));
	}));

scriptSelection(program.command('export'))
	.description('extract a script from a fullflash')
	.requiredOption('-f, --fullflash <file>', 'fullflash')
	.requiredOption('-o, --output <file>', 'script file')
	.action(action((options: ScriptOptions & { fullflash: string; output: string }, command) => {
		const flash = readFileSync(options.fullflash);
		const script = selectScript(command, flash, options);
		writeFileSync(options.output, extractScript(flash, script));
		console.log(`exported ${describeScript(script)}`);
	}));

scriptInput(program.command('info'))
	.description('print the header and the item counts of a script')
	.action(action((options: ScriptOptions, command) => {
		const script = decodeScript(loadScript(command, options));
		const { header, format } = script;
		console.log(`${format.family} format ${formatWords(header.format)}, version ${formatHex(header.version)}, ` +
			`hwid ${formatWords(header.hwids)}, mask ROM ${formatHex(header.maskRom)}`);
		format.entries.forEach((entry, i) => {
			const ref = header.entries[i];
			console.log(`entry ${entry.name}: ${typeof ref == 'number' ? formatHex(ref) : ref}`);
		});
		const counts = { node: 0, template: 0, data: 0 };
		for (const item of script.items)
			counts[item.kind]++;
		console.log(`${counts.node} nodes, ${counts.template} templates, ${counts.data} data blocks`);
	}));

scriptInput(program.command('disasm'))
	.description('disassemble a script')
	.option('-o, --output <file>', 'assembly file; standard output without it')
	.option('--listing', 'add the address and words of every line')
	.action(action((options: ScriptOptions & OutputOptions & { listing?: boolean }, command) => {
		output(disassemble(decodeScript(loadScript(command, options)), { listing: options.listing }), options);
	}));

program.command('asm')
	.description('assemble a script')
	.requiredOption('-i, --input <file>', 'assembly file')
	.requiredOption('-o, --output <file>', 'script file')
	.action(action((options: { input: string; output: string }) => {
		writeFileSync(options.output, encodeScript(assemble(readFileSync(options.input, 'utf8'))));
	}));

scriptInput(program.command('decompile'))
	.description('decompile a script to C-like source')
	.option('-o, --output <file>', 'source file; standard output without it')
	.option('--no-entry-names', 'keep sub_XXXX for the nodes of entry points')
	.action(action((options: ScriptOptions & OutputOptions & { entryNames: boolean }, command) => {
		output(decompile(decodeScript(loadScript(command, options)), { entryNames: options.entryNames }), options);
	}));

program.command('compile')
	.description('compile C-like source')
	.requiredOption('-i, --input <file>', 'source file')
	.requiredOption('-o, --output <file>', 'script file')
	.action(action((options: { input: string; output: string }) => {
		writeFileSync(options.output, encodeScript(compile(readFileSync(options.input, 'utf8'))));
	}));

interface RunOptions extends ScriptOptions, OutputOptions {
	entry: string;
	set: string[];
	calibration?: number[];
	resume: boolean;
}

scriptInput(program.command('run'))
	.description('run an entry point as the firmware does and trace every branch and command')
	.option('-e, --entry <name|address>', 'entry point name or node address', 'open')
	.option('-s, --set <Selector=Value>', 'set a selector, by name or index (repeatable)', collect, [])
	.option('--calibration <a,b,c,d>', 'EELITE DSetScal calibration words', parseCalibration)
	.option('--no-resume', 'stop at the first WaitMS or ExtLSMic')
	.option('-o, --output <file>', 'trace file; standard output without it')
	.action(action((options: RunOptions, command) => {
		const lines: string[] = [];
		const interpreter = new Interpreter(loadScript(command, options), {
			autoResume: options.resume,
			trace: (event) => {
				const line = formatTraceEvent(interpreter.format, event);
				if (line != null)
					lines.push(line);
			},
		});
		const status = interpreter.run(parseNumberOrName(options.entry), {
			selectors: parseSelectors(options.set),
			calibration: options.calibration,
		});
		output(lines.join('\n') + '\n', options);
		if (status == 'error')
			process.exitCode = 2;
	}));

program.parse();
