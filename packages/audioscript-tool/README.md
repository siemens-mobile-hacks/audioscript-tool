# @sie-js/audioscript-tool

The command line tool for the audio routing scripts of Siemens SGOLD and NewSGOLD phones, built on [@sie-js/audioscript](https://www.npmjs.com/package/@sie-js/audioscript).

```
pnpm add -g @sie-js/audioscript-tool
```

```
audioscript-tool list -f FF.bin                                 # scripts of a fullflash
audioscript-tool export -f FF.bin --hwid 0x28 -o EL71.bin       # extract one
audioscript-tool info -i EL71.bin                               # header and item counts
audioscript-tool decompile -i EL71.bin -o EL71.c                # C-like source
audioscript-tool compile -i EL71.c -o EL71.bin                  # back to the same bytes
audioscript-tool disasm -i EL71.bin --listing -o EL71.asm
audioscript-tool asm -i EL71.asm -o EL71.bin
audioscript-tool run -i EL71.bin -s Action=PlaySpk -s Format=PCM0 -s Volume=15
audioscript-tool run -f FF.bin --hwid 0x28 -e volume -s Volume=3
```

- A command that reads a script takes a raw script with `-i`, or a fullflash with `-f` and the script in it with `--offset` or `--hwid`.
- `run` follows the firmware interpreter and prints every branch selection and command with what the firmware executor does with it.
- `audioscript-tool <command> --help` lists the options of a command.
