# @sie-js/audioscript-tool

The command line tool for the audio routing scripts of Siemens SGOLD and NewSGOLD phones, built on [@sie-js/audioscript](https://www.npmjs.com/package/@sie-js/audioscript).

```
pnpm add -g @sie-js/audioscript-tool
```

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

`run` follows the firmware interpreter and prints every branch selection and command with what the firmware executor does with it. `audioscript-tool --help` lists every option.
