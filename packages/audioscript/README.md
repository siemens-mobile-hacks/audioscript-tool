# @sie-js/audioscript

Decoder, encoder, assembler, C-like decompiler and compiler, and interpreter for the audio routing scripts of Siemens SGOLD and NewSGOLD phones (PMB8875 and PMB8876 firmware). See [the format](docs/FORMAT.md). The command line tool is [@sie-js/audioscript-tool](https://www.npmjs.com/package/@sie-js/audioscript-tool).

```
pnpm add @sie-js/audioscript
```

Script images are bytes: the firmware's 16-bit little-endian words.

```ts
import { readFileSync } from 'node:fs';
import { compile, decodeScript, decompile, disassemble, encodeScript, findScripts, Interpreter } from '@sie-js/audioscript';

const data = new Uint8Array(readFileSync('EL71.bin'));
const script = decodeScript(data);

// C-like source and assembly, both back to the same bytes
const source = decompile(script);
const bytes = encodeScript(compile(source));
const listing = disassemble(script, { listing: true });

// Run an entry point as the firmware does and trace every branch and command
const interpreter = new Interpreter(data, { autoResume: true, trace: (event) => console.log(event) });
interpreter.run('open', { selectors: { Action: 'PlaySpk', Volume: 15 } });
// What the firmware runs on the volume message, the remembered volume node on S66
interpreter.runVolume({ selectors: { Volume: 3 } });

// Scripts in a fullflash
const scripts = findScripts(new Uint8Array(readFileSync('FF.bin')));
```

`findScripts` finds a script by its format words, sane `DSetScal` limits and a DSP mask ROM of `0x602`, `0x605`, `0x800` or `0x801`; a script with another mask ROM is not found.

Compiler and assembler errors are `SourceError`s with a line and column.
