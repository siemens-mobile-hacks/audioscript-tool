# @sie-js/audioscript-tool

Decompiler, compiler, assembler and interpreter for the audio routing scripts of Siemens SGOLD and NewSGOLD phones
(PMB8875 and PMB8876 firmware, x65, x75 and later models). See [docs/FORMAT.md](docs/FORMAT.md) for the format.

## Install

```
pnpm add @sie-js/audioscript-tool
```

## CLI

```
audioscript-tool list FF.bin                          # scripts of a fullflash
audioscript-tool export FF.bin EL71.bin --hwid 0x28   # extract one
audioscript-tool decompile EL71.bin -o EL71.c         # C-like source
audioscript-tool compile EL71.c -o EL71.bin           # back to the same bytes
audioscript-tool disasm --listing EL71.bin -o EL71.asm
audioscript-tool asm EL71.asm -o EL71.bin
audioscript-tool run EL71.bin open -s Action=PlaySpk -s Format=PCM0 -s Volume=15
audioscript-tool run -f FF.bin --hwid 0x28 volume -s Volume=3
```

`run` follows the firmware interpreter and prints every branch selection and command with what the firmware executor
does with it.

## Library

```ts
import { readFileSync } from 'node:fs';
import {
	bytesFromWords, compile, decodeScript, decompile, encodeScript, Interpreter, wordsFromBytes,
} from '@sie-js/audioscript-tool';

const words = wordsFromBytes(readFileSync('EL71.bin'));
const source = decompile(decodeScript(words));
const bytes = bytesFromWords(encodeScript(compile(source)));

const interpreter = new Interpreter(words, { autoResume: true, trace: (event) => console.log(event) });
interpreter.run('open', { selectors: { Action: 'PlaySpk', Volume: 15 } });
```

## Development

```
pnpm install
pnpm test
pnpm build
```

`tests/scripts` holds the scripts of the known firmwares. `tests/corpus.test.ts` puts each of them through every stage:
bytes, C-like source, assembly and its listing, the interpreter on every entry point and the fullflash
search. A new `.bin` there is tested without further changes.
