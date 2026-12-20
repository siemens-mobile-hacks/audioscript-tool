# audioscript

Tools for the audio routing scripts of Siemens SGOLD and NewSGOLD phones (PMB8875 and PMB8876 firmware, x65, x75 and later models): a decoder and encoder, an assembler, a C-like decompiler and compiler, and an interpreter that follows the firmware. See [the format](packages/audioscript/docs/FORMAT.md).

| Package | |
|---|---|
| [@sie-js/audioscript](packages/audioscript) | The library |
| [@sie-js/audioscript-tool](packages/audioscript-tool) | The `audioscript-tool` command |

## How do I build and test it?

```
pnpm install
pnpm test
pnpm build
```

`packages/audioscript/tests/scripts` holds the scripts of the known firmwares. `tests/corpus.test.ts` puts each of them through every stage: bytes, C-like source, assembly and its listing, the interpreter on every entry point and the fullflash search. A new `.bin` there is tested without further changes.

Run the command from the sources with `pnpm --filter @sie-js/audioscript-tool exec tsx --conditions=source src/cli.ts`.

## How is it released?

A push to `main` that changes the version in `packages/*/package.json` publishes that package to npm and creates a GitHub release `<name>@<version>`.
