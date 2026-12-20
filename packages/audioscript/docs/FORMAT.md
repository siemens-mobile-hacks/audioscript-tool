# Audio routing script format

Siemens SGOLD (PMB8875) and NewSGOLD (PMB8876) firmware configures the PASIC and the DSP audio graph by interpreting a per-phone script of 16-bit little-endian words (firmware module `add_interpreter`). EELITE block `0x45` replaces the built-in script when it is newer and has the same format words.

## Where is it in the firmware?

| Function | EL71v45 | CX75v25 | CF75v23 | S65v58 | S66v34 |
|---|---|---|---|---|---|
| `AudioRouting_MsgProc` | a04b4872 | a0827724 | | a1249e14 | a14a2558 |
| `audio_routing_select_script` | a0510b80 | a08d8fd4 | a087cc6c | | |
| `audio_routing_get_entry` | a0510c6a | a08d91d4 | a087ce6c | a12886cc | a1021e34 |
| `audio_routing_interpret` | a051201e | a08dadc8 | | | a10237b8 |
| `audio_routing_interpret_commands` | a051137e | a08d9c94 | a087d928 | | |
| `audio_routing_select_branch` | a0511f8a | a08dacdc | | | a1023a70 |
| `audio_routing_decode_args` | a05110e6 | | | | |
| `audio_routing_get_override_positions` | a05112f2 | | | | |
| `audio_routing_expand_template` | a05111a0 | | | | |
| `audio_routing_get_volume` | a0510d5c | | | | |
| `audio_routing_execute_command` | a04b33e0 | | | | |
| `audio_script_exec_cmd` | | a08282e4 | a07de0f8 | | |
| `dsp_update_afe_register` | a07fe9d8 | | | | |
| `audio_routing_get_command_name` | a0510e0a | | | | |
| `audio_routing_make_script_info_trace` | a04b42d0 | | | | |
| Selector name table (data) | a0511688 | a08d9ff8 | | | |

## How does a script name its format?

Four header words, the format words, select the layout; the script carries no other format name. They are config versions: `audio_routing_select_script` checks `DSPConf`, `ASICConf` and `FunConf` by name and skips the second word, and the script info lists them as `FunConf.ASICConf.DSPConf.x`. EL71 checks the same positions without names. `FunConf` alone tells the PMB8875 layouts apart, and they differ in their entry points, so it probably versions the set of script functions.

| Format words | Layout in the code | Scripts | Header words | HWIDs | Entry points | Selectors |
|---|---|---|---:|---:|---|---:|
| `2, x, 1\|2, 4` at `0x15` | `PMB8876` | C81, E71, EL71, M81, S68, S75, SL75 | `0x1B` | 2 | `0x10` open, `0x11` close, `0x12` add, `0x13` remove, `0x14` volume, `0x19` msg 0x1642 | 16 |
| `3, x, 3, A` at `0x13` | `PMB8875` | x65, C72, C75, CF75, ME75 | `0x19` | 2 | `0x10` open, `0x11` close, `0x12` volume, `0x17`, `0x18` | 22 |
| `3, x, 3, 5` at `0x13` | `PMB8875_SESSION` | CX75, M75 | `0x1A` | 2 | as `PMB8875`, and `0x19` | 22 |
| `3, x, 3, 8` at `0x11` | `PMB8875_1HWID` | S66 | `0x16` | 1 | `0x0F` open, `0x10` close, `0x15` | 22 |

The header is word 0 version, then the HWIDs, the DSP mask ROM, twelve `DSetScal` words (two sets of default 0/1, minimum 0/1, maximum 0/1), the entry points and the format words. PMB8876 word `0x1A` has no known meaning. An entry below the header size is unused. EL71 selects the script by HWID, CX75 and CF75 by DSP mask ROM (`0x602`/`0x605`).

## Which entry points are there?

An entry point is a header word that `audio_routing_get_entry` accepts; `AudioRouting_MsgProc` runs each on a message. Every firmware at hand accepts the same set as its layout: EL71v45, E71v45, C81v51, S68v52, S75v52 and SL75v52 for PMB8876; CX75v25 and M75v25 for `PMB8875_SESSION`; CF75v23, S65v58, C65v56, C72v22, CX70v56, SK65v50 and SL65v53 for `PMB8875`; S66v34 for `PMB8875_1HWID`.

The messages that run the entries after the format words differ between models, so these entries are named after their word (`word15`, `word17`, `word18`, `word19`):

| Model | Message → entry |
|---|---|
| S65 | 2 → `0x17`, `0x15` → `0x18` |
| CX75 | 2 → `0x19`, 3 → `0x17`, `0x18` → `0x18` |
| S66 | 2 → `0x15` |

PMB8876 also runs script word 1000 (`0x3E8`) on message `0x1657`. In every known script that word lies inside a node and names no node.

## How long is a script?

The firmware size table gives the length in words. In PMB8876 scripts it counts one word after the last node that nothing reaches, `0xB71F` in every known script; it is not a sum, XOR or CRC of the script and its meaning is unknown. PMB8875 scripts end with the last argument of their last command.

The firmware computes a CRC16 of the whole script (poly `0x8408` reflected, init `0xFFFF`) only for trace message `0x8D` in `audio_routing_make_script_info_trace`, and never checks it.

## How are nodes and commands encoded?

- Node: `selector << 9 | branches`. Selector 0 (`Indep`) always takes branch 0. Every branch starts with `items << 10 | length`, the length including the header; a branch without items is one word.
- Command: `opcode << 9 | packed << 7 | absolute << 6 | count`. Packed commands store two byte arguments per word, high byte first, in `(count + 1) / 2` data words.
- `CallSubC target` (`0x7E01`) calls a node.
- `CallFunT template, overrides...`: the template is `mask high, mask low, command word, fixed arguments`; mask bit `i` marks argument `i` as taken from the call. The call is `2 + popcount(mask)` words long, and its own packed and absolute bits apply, not the template's.
- `NoCmd` is one word whatever its count.

In every known script PASIC commands (`0x11..0x1F`) are packed and all others are not, only PMB8876 `DConfJTab` uses the absolute bit, and `CallFunT` and `CallSubC` words carry no flags.

## How does the interpreter run a script?

As the interpreters of EL71v45 and CX75v25 do, it keeps the word index, the item counter and item limit of the current branch, and a call stack of those three. The firmware enters a script only at an entry point and goes on only through `CallSubC` and `CallFunT`; its other calls of `audio_routing_interpret` resume a suspended run.

- Selecting a branch: the firmware faults only when the selector value is above the branch count; a value equal to it reads the word after the last branch as a branch header.
- PMB8875 remembers the node of selectors 14 and 15 (volume). S66, which has no volume entry, reruns that node on its volume message.
- `NoCmd` counts an item without moving to the next word: as anything but the last item it repeats until the branch ends.
- `DConfJTab`: the arguments become `count, word0 + counter[word0 >> 13], ...` and that counter grows by `0x100`. On PMB8876 the absolute bit keeps `word0` and the counters and sends the DSP `-count`, and `JTabBank 1` adds `0x80` to `word0`. `JTabReset x` clears the counters (6 on PMB8876, 5 on PMB8875) and sends `DConfJTab(1, x)`.
- `DSetScal set` takes the EELITE calibration when present, else the header defaults, and replaces calibration words outside the header minimum and maximum by the defaults. For set 1 the firmware checks argument words 2-3 instead of 0-1, which still hold the previous command's arguments.
- The override position list of `CallFunT` is zero-filled: a template without holes still takes argument 0 from the word after the call.
- When the executor returns 1 (`WaitMS`, `ExtLSMic`, the PMB8875 audio session commands), the interpreter saves its state and resumes after the command on the next message.

## What does each executor do with a command?

| Opcodes | PMB8876 (EL71) | `PMB8875_SESSION` (CX75, M75) | `PMB8875`, `PMB8875_1HWID` (CF75 and the rest) |
|---|---|---|---|
| `01..0B` filter sets | reject | store | reject |
| `0C` PostFilt, `0E` SetVol | reject | audio session, suspend | reject |
| `0D`, `0F` | reject | ignored | reject |
| `11` ASetAmpG path 0 | store the gain, set it only for code `0x39` | as PMB8876 | as PMB8876 |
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

## What does the C-like source look like?

`decompile` and `compile` translate between the bytecode and a C-like language. It has C syntax, so editors and C tools read it, but nothing that only a C compiler needs: no include with the declarations of the commands and selectors, no prototypes and no struct type for the header. Functions may be used before their definition. Compiling decompiled source gives the original bytes, because items keep their order in the file.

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
	.open = entry_open,                            /* entry points; a missing one is 0 */
	.format = { 0x0002, 0x0016, 0x0001, 0x0004 }, /* required: it selects the layout */
});

/* A static inline function is a CallFunT template: its parameters are the holes, used once each */
static inline void set_volume(uint16_t level, uint16_t channel) {
	DSetVol(channel, level, 0x0000, 0x0000);
}

/* A function is a node: commands and calls run in order */
void entry_open(void) {
	AspQuery(0x0000);
	route();                      /* CallSubC */
	set_volume(0x4000, 0x0010);   /* CallFunT */
	DConfJTabAbs(0x2003, 0x0006); /* DConfJTab with the absolute bit */
	switch (Volume) {             /* a switch among other statements becomes a node of its own */
		case Volume_Step0:
			ASetAmpG(SPEAKER, 0x39);
			break;
	}
}

/* A function that is one switch is a node with a selector */
void route(void) {
	switch (Action) {
		case Action_PlaySpk:
		case Action_PlayWired: /* identical branches */
			ASetAmpG(SPEAKER, 0x02);
			break;
		case Action_Record:    /* the last case gives the branch count; missing ones are empty */
			break;
	}
}

const uint16_t data_0f69[] = { 0x0A14, 0x0403 }; /* words no node or template covers */
```

- `switch (Selector)` names a selector; its values are the constants `<selector>_<value>`.
- Every case ends with `break`. There is no `default`: the bytecode has a branch per value.
- Command arguments are constant expressions over numbers and `#define`, `enum` and `static const` values. Commands take a fixed number of arguments, except `DConfJTab` and the commands no script uses; PASIC commands take bytes.
- `CallSubC(address)` calls an address where no node starts; an entry point may also be an address.
- An item whose encoding has no C form (flags that differ from the opcode defaults, other argument counts, packed templates) is decompiled as data with its assembly in a comment. No known script has one.
- The only preprocessor line is an object-like `#define`.

## What does the assembly look like?

`disassemble` and `assemble` use an assembly that maps one-to-one to the words; only branch lengths and item counts are computed. `disassemble(script, { listing: true })` adds the address and encoded words of every line as a comment, and the listing still assembles.

## What about code that no entry point reaches?

In every known script the walk from the entry points decodes everything it reaches, and every call and entry point it meets goes to a decoded node. It still leaves nodes and templates that no call or entry point of the reached code names: dead code the firmware never runs. A word of reached code or header that equals the address of one is a command word (such as `ACtrlPPAm` `0x2483` in SL75 and node word `0x0212` in x65), a `DConfJTab`, `DConf2S` or `ASetAmpG` argument, or `DSetScal` header word 6.

The decoder finds these nodes and templates by sweeping the gaps. It takes such a node together with the unknown nodes it calls and the unknown templates it uses, and only when all of them decode, re-encode to the same words and fit in free words without overlapping, every node has a branch, and every new template has holes, a known opcode with its argument count and canonical flags. Words that do not decode stay data; in the known scripts that is only the trailing word of PMB8876.
