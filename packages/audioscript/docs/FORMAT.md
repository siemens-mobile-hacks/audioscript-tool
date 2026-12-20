# Audio routing script format

Siemens SGOLD (PMB8875) and NewSGOLD (PMB8876) firmware configures the PASIC and the DSP audio graph by interpreting a
per-phone script of 16-bit little-endian words (firmware module `add_interpreter`). The firmware picks the script whose
header HWID equals the phone HWID; in service mode EELITE block `0x45` replaces it.

Firmware references:

| Firmware | Function | Address |
|---|---|---|
| EL71v45 | `audio_routing_interpret` | `0xA051201E` |
| EL71v45 | `audio_routing_interpret_commands` | `0xA051137E` |
| EL71v45 | `audio_routing_select_branch`, `audio_routing_decode_args`, `audio_routing_expand_template`, `audio_routing_get_volume` | by name |
| EL71v45 | `audio_routing_execute_command` | `0xA04B33E0` |
| EL71v45 | `audio_routing_get_command_name` | `0xA0510E0A` |
| CX75v25 | interpreter commands / select branch | `0xA08D9C94` / `0xA08DACDC` |
| CX75v25 | `audio_script_exec_cmd` | `0xA08282E4` |
| CF75v23 | interpreter commands / executor | `0xA087D928` / `0xA07DE0F8` |

## Formats

The script names no format: four header words do, and they select the layout. They are config versions; the PMB8875
firmware checks three of them by name when it selects the script (CX75v25 `audio_routing_select_script` `0xA08D8FD4`,
CF75v23 `0xA087CC6C`): `DSPConf`, a word it does not check, `ASICConf` and `FunConf`; its script info lists them as
`FunConf.ASICConf.DSPConf.x`. EL71 checks the same positions without names. The layouts differ in their entry points,
and `FunConf` is what tells PMB8875 layouts apart, which suggests it versions the set of script functions (inferred).

| Format words | Layout in the code | Scripts | Header words | HWIDs | Entry points | Selectors |
|---|---|---|---:|---:|---|---:|
| `2, x, 1\|2, 4` at `0x15` | `PMB8876` | C81, E71, EL71, M81, S68, S75, SL75 | `0x1B` | 2 | `0x10` open, `0x11` close, `0x12` add, `0x13` remove, `0x14` volume, `0x19` msg 0x1642 | 16 |
| `3, x, 3, A` at `0x13` | `PMB8875` | x65, C72, C75, CF75, ME75 | `0x19` | 2 | `0x10` open, `0x11` close, `0x12` volume, `0x17`, `0x18` | 22 |
| `3, x, 3, 5` at `0x13` | `PMB8875_SESSION` | CX75, M75 | `0x1A` | 2 | as above, and `0x19` | 22 |
| `3, x, 3, 8` at `0x11` | `PMB8875_1HWID` | S66 | `0x16` | 1 | `0x0F` open, `0x10` close, `0x15` | 22 |

Header: word 0 version, then the HWIDs, the DSP Mask ROM, twelve `DSetScal` words (two sets of default 0/1, minimum
0/1, maximum 0/1), the entry points and the format words. PMB8876 word `0x1A` has no known meaning. An entry below the
header size is unused. CX75 and CF75 select the script by DSP mask ROM (`0x602`/`0x605`), EL71 by HWID.

Entry points are the header words the firmware accepts (`audio_routing_get_entry`: EL71v45 `0xA0510CA4`, CX75v25
`0xA08D91D4`, CF75v23 `0xA087CE6C`, S65v58 `0xA12886CC`, S66v34 `0xA1021E34`); each runs on a message of
`AudioRouting_MsgProc`. The messages that run the PMB8875 entries after the format words differ between models (S65: `0x17` on message 2, `0x18` on
`0x15`; CX75: `0x19` on 2, `0x17` on 3, `0x18` on `0x18`; S66: `0x15` on 2), so they are named after their word: `word17`, `word18`,
`word19`. `audio_routing_get_entry` accepts the same set in every firmware at hand: EL71v45, E71v45, C81v51, S68v52,
S75v52, SL75v52 (PMB8876); CX75v25, M75v25 (`0x19` too); CF75v23, S65v58, C65v56, C72v22, CX70v56, SK65v50, SL65v53.
PMB8876 also runs script word 1000 on message `0x1657`: in every known script that word lies inside a node and names
no node. S66v34 accepts `0x0F`, `0x10` and `0x15`, named `word15`.

In PMB8876 scripts the size table of the firmware counts one word after the last node that nothing reaches: `0xB71F` in
every known script. It is not a sum, XOR or CRC of the script and its meaning is unknown. PMB8875 scripts end with the
last argument of their last command. The firmware computes a CRC16 of the whole script (poly `0x8408` reflected, init `0xFFFF`) only
for trace message `0x8D` and never checks it (EL71v45 `audio_routing_make_script_info_trace` `0xA04B42D0`).

## Words

- Node: `selector << 9 | branches`. Selector 0 (`Indep`) always takes branch 0. Every branch starts with
  `items << 10 | length`, the length including the header; a branch without items is one word.
- Command: `opcode << 9 | packed << 7 | absolute << 6 | count`. Packed commands store two byte arguments per word, high
  byte first, in `(count + 1) / 2` data words.
- `CallSubC target` (`0x7E01`) calls a node.
- `CallFunT template, overrides...`: the template is `mask high, mask low, command word, fixed arguments`; mask bit `i`
  marks argument `i` as taken from the call. The call is `2 + popcount(mask)` words long and its own packed and absolute
  bits apply, not the template's.
- `NoCmd` is one word whatever its count.

In every known script PASIC commands (`0x11..0x1F`) are packed and all others are not; only PMB8876 `DConfJTab` uses
the absolute bit; `CallFunT` and `CallSubC` words carry no flags.

## Interpreter

State: word index, item counter and item limit of the current branch, and a call stack of those three.

- Selecting a branch: the firmware faults only when the selector value is above the branch count; a value equal to it
  reads the word after the last branch as a branch header. PMB8875 remembers the node of selectors 14 and 15 (volume);
  S66, which has no volume entry, reruns that node on its volume message (S66v34 `AudioRouting_MsgProc` `0xA14A2558`).
- `NoCmd` counts an item without moving to the next word: as anything but the last item it repeats until the branch
  ends.
- `DConfJTab`: arguments become `count, word0 + counter[word0 >> 13], ...` and that counter grows by `0x100`. On PMB8876
  the absolute bit keeps `word0` and the counters and sends the DSP `-count`, and `JTabBank 1` adds `0x80` to `word0`.
  `JTabReset x` clears the counters (6 on PMB8876, 5 on PMB8875) and sends `DConfJTab(1, x)`.
- `DSetScal set` takes the EELITE calibration when present, else the header defaults, and replaces calibration words
  outside the header minimum and maximum by the defaults. For set 1 the firmware checks argument words 2-3 instead of
  0-1, which still hold the previous command's arguments.
- The override position list of `CallFunT` is zero-filled: a template without holes still takes argument 0 from the
  word after the call.
- When the executor returns 1 (`WaitMS`, `ExtLSMic`, PMB8875 audio session commands) the interpreter saves its state and
  resumes after the command on the next message.

## Executors

| Opcodes | PMB8876 (EL71) | PMB8875_SESSION (CX75, M75) | PMB8875, PMB8875_1HWID (CF75 and the rest) |
|---|---|---|---|
| `01..0B` filter sets | reject | store | reject |
| `0C` PostFilt, `0E` SetVol | reject | audio session, suspend | reject |
| `11..1F` PASIC | execute | execute | execute |
| `21..25`, `28..2D` DSP | execute | execute | execute |
| `2E`, `2F` DSP 50, 49 | execute | reject | reject |
| `30` WaitMS, `31` ExtLSMic | suspend | suspend | suspend |
| `32` Exit | fatal pickoff | non-fatal pickoff, continue | non-fatal pickoff, continue |
| `34` ExtLS, `35` ExtMic | message | message | message |
| `36` JTabBank | bank 0 / `0x80` | reject | ignored |
| `37` | ignored | post-filter flag | reject |
| `38` AudioMute, `39` | reject | session mute, ignored | reject |
| `3A..3D` DAFE | `dsp_update_afe_register` | reject | reject |

## Language

`decompile` and `compile` translate between the bytecode and a C-like language: C syntax, so editors and C tools
read it, without what only a C compiler would need, such as an include with the declarations of the commands and the
selectors, prototypes or a struct type for the header. Functions may be used before their definition. Compiling
decompiled source gives the original bytes: items keep their order in the file.

```c
#define SPEAKER 4

/* Fields follow the words of the header; which fields there are depends on the format */
HEADER({
	.version = 0x0025,
	.hwid = { 0x0028, 0x002E },
	.mask_rom = 0x0801,
	.scal = {
		{ .def = { 0x2000, 0x2000 }, .min = { 0x1000, 0x1000 }, .max = { 0x3000, 0x3000 } },
		{ .def = { 0x2000, 0x2000 }, .min = { 0x1000, 0x1000 }, .max = { 0x3000, 0x3000 } },
	},
	.open = entry_open,                    /* entry points; a missing one is 0 */
	.format = { 0x0002, 0x0016, 0x0001, 0x0004 },        /* required: it selects the layout, as in the firmware */
});

/* A static inline function is a CallFunT template: its parameters are the holes, used once each */
static inline void set_volume(uint16_t level, uint16_t channel) {
	DSetVol(channel, level, 0x0000, 0x0000);
}

/* A function is a node: commands and calls run in order */
void entry_open(void) {
	AspQuery(0x0000);
	route();                               /* CallSubC */
	set_volume(0x4000, 0x0010);            /* CallFunT */
	DConfJTabAbs(0x2003, 0x0006);          /* DConfJTab with the absolute bit */
	switch (Volume) {               /* a switch among other statements becomes a node of its own */
		case Volume_Step0:
			ASetAmpG(SPEAKER, 0x39);
			break;
	}
}

/* A function that is one switch is a node with a selector */
void route(void) {
	switch (Action) {
		case Action_PlaySpk:
		case Action_PlayWired:             /* identical branches */
			ASetAmpG(SPEAKER, 0x02);
			break;
		case Action_Record:                /* the last case gives the branch count; missing ones are empty */
			break;
	}
}

const uint16_t data_0f69[] = { 0x0A14, 0x0403 };  /* words no node or template covers */
```

- `switch (Selector)` names a selector; its values are the constants `<selector>_<value>`.
- Every case ends with `break`; there is no `default`: the bytecode has a branch per value.
- Command arguments are constant expressions over numbers, `#define`, `enum` and `static const` values.
  Commands take a fixed number of arguments, except DConfJTab and commands no script uses; PASIC commands take bytes.
- `CallSubC(address)` calls an address where no node starts; an entry point may also be an address.
- Items whose encoding has no C form (flags that differ from the opcode defaults, other argument counts, packed
  templates) are decompiled as data with their assembly in a comment; no known script has one.
- The only preprocessor line is an object-like `#define`.

`disasm` and `asm` use an assembly that maps one-to-one to the words; only branch lengths and item counts are computed.
`disasm --listing` adds the address and encoded words of every line as a comment, and the listing still assembles.

The firmware enters a script only at a header entry point (`AudioRouting_MsgProc`) and goes on only through `CallSubC`
and `CallFunT`; its other calls of the interpreter resume a suspended run (EL71v45 `audio_routing_interpret`
`0xA051201E`, CX75v25 `0xA08DADC8`). In every known script the entry walk decodes all it reaches, and every call and entry
point it meets goes to a decoded node, yet it leaves 556 nodes and templates in all: dead code the firmware never runs.
No call or entry point of the reached code names them; the 147 words of reached code or header equal to the address of
one are command words (123, such as `ACtrlPPAm` `0x2483` in SL75 and node word `0x0212` in x65), `DConfJTab`,
`DConf2S` and `ASetAmpG` arguments (18) and `DSetScal` header word 6 (6).

The decoder finds these nodes and templates by sweeping the gaps. Such a node is taken together
with the unknown nodes it calls and the unknown templates it uses, only when all of them decode, re-encode to the same
words, fit in free words without overlapping, every node has a branch and every new template has holes, a known opcode
with its argument count and canonical flags. Words that do not decode stay data; in the known scripts that is only the
trailing word of PMB8876.
