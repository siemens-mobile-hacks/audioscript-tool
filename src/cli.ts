#!/usr/bin/env node
import { readFileSync, writeFileSync } from 'node:fs';
import { parseArgs, ParseArgsConfig } from 'node:util';
import { assemble } from '#src/asm/assemble.js';
import { disassemble } from '#src/asm/disassemble.js';
import { decodeScript } from '#src/bytecode/decode.js';
import { encodeScript } from '#src/bytecode/encode.js';
import { bytesFromWords, formatHex, wordsFromBytes } from '#src/bytecode/words.js';
import { extractScript, findScripts, FoundScript } from '#src/fullflash.js';
import { Interpreter, SelectorValues } from '#src/interpreter/Interpreter.js';
import { formatTraceEvent } from '#src/interpreter/trace.js';
import { compile } from '#src/lang/compile.js';
import { decompile } from '#src/lang/decompile.js';

const USAGE = `usage: audioscript-tool <command> [options]

commands:
  list <fullflash>                      list the audio scripts of a fullflash
  export <fullflash> <output.bin>       extract a script (--offset, --hwid select one)
  info <script>                         print the header
  disasm <script> [-o out.asm]          disassemble (--listing adds addresses and words)
  asm <input.asm> -o <out.bin>          assemble
  decompile <script> [-o out.c]         decompile to C-like source
      --no-entry-names                  keep sub_XXXX for the nodes of entry points
  compile <input.c> -o <out.bin>        compile C-like source
  run <script> [entry]                  interpret an entry point (default open) and trace every command
      -s, --set <Selector=Value>        set a selector, by name or index (repeatable)
      --calibration <a,b,c,d>           EELITE DSetScal calibration words
      --no-resume                       stop at the first WaitMS or ExtLSMic

<script> is a raw script, or a fullflash with -f (--offset, --hwid select the script).
Numbers take 0x for hex.`;

const OPTIONS = {
	output: { type: 'string', short: 'o' },
	fullflash: { type: 'boolean', short: 'f' },
	offset: { type: 'string' },
	hwid: { type: 'string' },
	set: { type: 'string', short: 's', multiple: true },
	calibration: { type: 'string' },
	'no-resume': { type: 'boolean' },
	'no-entry-names': { type: 'boolean' },
	listing: { type: 'boolean' },
	help: { type: 'boolean', short: 'h' },
} satisfies ParseArgsConfig['options'];

type Values = ReturnType<typeof parseArgs<{ options: typeof OPTIONS; allowPositionals: true }>>['values'];

class UsageError extends Error {
}

function parseNumber(text: string): number {
	const value = Number(text);
	if (!Number.isInteger(value))
		throw new UsageError(`expected an integer, got ${text}`);
	return value;
}

function selectScript(flash: Uint8Array, values: Values): FoundScript {
	let scripts = findScripts(flash);
	if (values.offset != null) {
		const offset = parseNumber(values.offset);
		scripts = scripts.filter((script) => script.offset == offset || script.address == offset);
	}
	if (values.hwid != null) {
		const hwid = parseNumber(values.hwid);
		scripts = scripts.filter((script) => script.hwids.includes(hwid));
	}
	if (scripts.length != 1)
		throw new UsageError(`${scripts.length} scripts match, select one with --offset or --hwid`);
	return scripts[0];
}

function loadScript(path: string, values: Values): Uint16Array {
	const data = readFileSync(path);
	return wordsFromBytes(values.fullflash ? extractScript(data, selectScript(data, values)) : data);
}

function output(text: string | Uint8Array, values: Values, required = false): void {
	if (values.output != null) {
		writeFileSync(values.output, text);
	} else if (required) {
		throw new UsageError('-o is required');
	} else {
		process.stdout.write(text);
	}
}

function parseSelectors(assignments: string[] = []): SelectorValues {
	const selectors: SelectorValues = {};
	for (const assignment of assignments) {
		const match = /^([^=]+)=(.+)$/.exec(assignment);
		if (match == null)
			throw new UsageError(`expected Selector=Value, got ${assignment}`);
		const value = match[2];
		selectors[match[1]] = /^(0x[0-9a-f]+|[0-9]+)$/i.test(value) ? Number(value) : value;
	}
	return selectors;
}

function formatWords(words: number[]): string {
	return words.map((word) => formatHex(word)).join('/');
}

function describeScript(script: FoundScript): string {
	return `${formatHex(script.address, 8)} ${script.format.family} format ${formatWords(script.formatWords)} ` +
		`version ${formatHex(script.version)} ` +
		`hwid ${script.hwids.map((hwid) => formatHex(hwid)).join('/')} mask ROM ${formatHex(script.maskRom)} ` +
		`${formatHex(script.wordCount)} words${script.sizeFromTable ? '' : ' (walked)'}`;
}

function main(argv: string[]): number {
	const { values, positionals } = parseArgs({ args: argv, options: OPTIONS, allowPositionals: true });
	const [command, ...args] = positionals;
	if (values.help || command == null) {
		console.log(USAGE);
		return command == null && !values.help ? 1 : 0;
	}
	const arg = (index: number, name: string): string => {
		const value = args[index];
		if (value == null)
			throw new UsageError(`missing ${name}`);
		return value;
	};

	switch (command) {
		case 'list':
			for (const script of findScripts(readFileSync(arg(0, 'fullflash'))))
				console.log(describeScript(script));
			break;
		case 'export': {
			const flash = readFileSync(arg(0, 'fullflash'));
			const script = selectScript(flash, values);
			writeFileSync(arg(1, 'output'), extractScript(flash, script));
			console.log(`exported ${describeScript(script)}`);
			break;
		}
		case 'info': {
			const script = decodeScript(loadScript(arg(0, 'script'), values));
			const { header, format } = script;
			console.log(`${format.family} format ${formatWords(header.format)}, version ${formatHex(header.version)}, ` +
				`hwid ${header.hwids.map((hwid) => formatHex(hwid)).join('/')}, mask ROM ${formatHex(header.maskRom)}`);
			format.entries.forEach((entry, i) => {
				const ref = header.entries[i];
				console.log(`entry ${entry.name}: ${typeof ref == 'number' ? formatHex(ref) : ref}`);
			});
			const counts = { node: 0, template: 0, data: 0 };
			for (const item of script.items)
				counts[item.kind]++;
			console.log(`${counts.node} nodes, ${counts.template} templates, ${counts.data} data blocks`);
			break;
		}
		case 'disasm':
			output(disassemble(decodeScript(loadScript(arg(0, 'script'), values)), { listing: values.listing }), values);
			break;
		case 'asm':
			output(bytesFromWords(encodeScript(assemble(readFileSync(arg(0, 'input'), 'utf8')))), values, true);
			break;
		case 'decompile': {
			const script = decodeScript(loadScript(arg(0, 'script'), values));
			output(decompile(script, { entryNames: !values['no-entry-names'] }), values);
			break;
		}
		case 'compile':
			output(bytesFromWords(encodeScript(compile(readFileSync(arg(0, 'input'), 'utf8')))), values, true);
			break;
		case 'run': {
			const words = loadScript(arg(0, 'script'), values);
			const lines: string[] = [];
			const interpreter = new Interpreter(words, {
				autoResume: !values['no-resume'],
				trace: (event) => {
					const line = formatTraceEvent(interpreter.format, event);
					if (line != null)
						lines.push(line);
				},
			});
			const entry = args[1] ?? 'open';
			const calibration = values.calibration?.split(',').map(parseNumber);
			const status = interpreter.run(/^(0x[0-9a-f]+|[0-9]+)$/i.test(entry) ? Number(entry) : entry,
				{ selectors: parseSelectors(values.set), calibration });
			output(lines.join('\n') + '\n', values);
			return status == 'error' ? 2 : 0;
		}
		default:
			throw new UsageError(`unknown command ${command}`);
	}
	return 0;
}

try {
	process.exitCode = main(process.argv.slice(2));
} catch (error) {
	if (!(error instanceof Error))
		throw error;
	console.error(`error: ${error.message}`);
	process.exitCode = 1;
}
