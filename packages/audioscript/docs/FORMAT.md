# Audio routing script format

The audio routing script configures the PASIC and the DSP audio graph of Siemens SGOLD (PMB8875) and NewSGOLD (PMB8876) phones. It is a bytecode of 16-bit little-endian words that the firmware module `add_interpreter` runs.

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

## How does the firmware pick and run a script?

- EL71 picks the built-in script by HWID; CX75 and CF75 pick it by DSP mask ROM (`0x602` or `0x605`).
- EELITE block `0x45` replaces the built-in script when its version is higher and its format words are the same.
- `AudioRouting_MsgProc` runs an entry point on a message. All other calls of `audio_routing_interpret` resume a suspended run.
- From an entry point the interpreter goes on only through `CallSubC` and `CallFunT`.

## What is in the header?

| Words | Field |
|---|---|
| 0 | version of the script |
| 1, 2 | HWIDs; S66 has one |
| next | DSP mask ROM |
| next 12 | `DSetScal` defaults and limits: default, minimum, maximum of set 0, two words each, then set 1 |
| rest | entry points, format words and, on PMB8876, word `0x1A` of unknown meaning |

## Which layouts are there?

The four format words select the layout. The script has no other format name.

| Layout in the code | Format words | Header words | HWIDs | Selectors | Scripts |
|---|---|---:|---:|---:|---|
| `PMB8876` | `2, x, 1\|2, 4` at `0x15` | `0x1B` | 2 | 16 | C81, E71, EL71, M81, S68, S75, SL75 |
| `PMB8875` | `3, x, 3, A` at `0x13` | `0x19` | 2 | 22 | x65, C72, C75, CF75, ME75 |
| `PMB8875_SESSION` | `3, x, 3, 5` at `0x13` | `0x1A` | 2 | 22 | CX75, M75 |
| `PMB8875_1HWID` | `3, x, 3, 8` at `0x11` | `0x16` | 1 | 22 | S66 |

## What do the format words mean?

They are config versions. `audio_routing_select_script` checks three of them by name and lists them in the script info as `FunConf.ASICConf.DSPConf.x`.

| Word | Name | Checked |
|---|---|---|
| 1 | `DSPConf` | yes |
| 2 | | no |
| 3 | `ASICConf` | yes |
| 4 | `FunConf` | yes |

- EL71 checks the same positions without names.
- `FunConf` alone tells the PMB8875 layouts apart, and those differ in their entry points. It probably versions the set of script functions; this is an inference.

## Which entry points are there?

An entry point is a header word that `audio_routing_get_entry` accepts.

| Layout | Entry points |
|---|---|
| `PMB8876` | `0x10` open, `0x11` close, `0x12` add, `0x13` remove, `0x14` volume, `0x19` msg1642 |
| `PMB8875` | `0x10` open, `0x11` close, `0x12` volume, `0x17` word17, `0x18` word18 |
| `PMB8875_SESSION` | as `PMB8875`, and `0x19` word19 |
| `PMB8875_1HWID` | `0x0F` open, `0x10` close, `0x15` word15 |

Every firmware at hand accepts exactly the set of its layout:

| Layout | Firmwares checked |
|---|---|
| `PMB8876` | EL71v45, E71v45, C81v51, S68v52, S75v52, SL75v52 |
| `PMB8875` | CF75v23, S65v58, C65v56, C72v22, CX70v56, SK65v50, SL65v53 |
| `PMB8875_SESSION` | CX75v25, M75v25 |
| `PMB8875_1HWID` | S66v34 |

The wordNN entries have no name because the messages that run them differ between models:

| Model | Message → entry |
|---|---|
| S65 | 2 → `0x17`, `0x15` → `0x18` |
| CX75 | 2 → `0x19`, 3 → `0x17`, `0x18` → `0x18` |
| S66 | 2 → `0x15` |

PMB8876 also runs script word 1000 (`0x3E8`) on message `0x1657`. In every known script that word lies inside a node and points to no node.

## How long is a script?

- The firmware size table gives the length in words.
- PMB8876 scripts end with one word that nothing reaches: `0xB71F` in every known script. It is not a sum, XOR or CRC of the script; its meaning is unknown.
- PMB8875 scripts end with the last argument of their last command.
- `audio_routing_make_script_info_trace` sends a CRC16 of the whole script (poly `0x8408` reflected, init `0xFFFF`) in trace message `0x8D`. Nothing checks it.

## How are the words encoded?

| Item | Words | Notes |
|---|---|---|
| Node | `selector << 9 \| branches`, then the branches | selector 0 (`Indep`) always takes branch 0 |
| Branch | `items << 10 \| length`, then the commands | the length includes this word; an empty branch is one word |
| Command | `opcode << 9 \| packed << 7 \| absolute << 6 \| count`, then the arguments | packed: two byte arguments per word, high byte first, `(count + 1) / 2` words |
| `NoCmd` | one word | whatever its count |
| `CallSubC` | `0x7E01`, target | calls a node |
| `CallFunT` | command word, template, then one word per hole | `2 + holes` words; its own packed and absolute bits apply, not the template's |
| Template | mask high, mask low, command word, fixed arguments | mask bit `i` takes argument `i` from the call |

In every known script:

- PASIC commands (`0x11..0x1F`) are packed and all others are not.
- Only PMB8876 `DConfJTab` uses the absolute bit.
- `CallFunT` and `CallSubC` words carry no flags.

## What does the interpreter do that is easy to miss?

The interpreters of EL71v45 and CX75v25 keep the word index, the item counter and the item limit of the current branch, and a call stack of those three.

| Case | What happens |
|---|---|
| Selector value above the branch count | fault |
| Selector value equal to the branch count | the word after the last branch is read as a branch header |
| Node of selector 14 or 15 (volume) | PMB8875 remembers it; S66, which has no volume entry, reruns it on its volume message |
| `NoCmd` | counts an item without moving on: anywhere but last it repeats until the branch ends |
| `DConfJTab` | arguments become `count, word0 + counter[word0 >> 13], ...`; that counter grows by `0x100` |
| `DConfJTab` with the absolute bit (PMB8876) | keeps `word0` and the counters, sends the DSP `-count` |
| `JTabBank 1` (PMB8876) | adds `0x80` to `word0` of later `DConfJTab` |
| `JTabReset x` | clears the counters (6 on PMB8876, 5 on PMB8875), sends `DConfJTab(1, x)` |
| `DSetScal set` | takes the EELITE calibration if present, else the header defaults; calibration words outside the header limits become the defaults |
| `DSetScal 1` | checks argument words 2-3 instead of 0-1, which still hold the previous command's arguments |
| `CallFunT` to a template without holes | still takes argument 0 from the word after the call: the override list is zero-filled |
| Executor returns 1 (`WaitMS`, `ExtLSMic`, PMB8875 session commands) | the run suspends and resumes after the command on the next message |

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

## How does the C-like source map to the bytecode?

`decompile` and `compile` translate between the bytecode and a language with C syntax, so editors and C tools read it. It leaves out what only a C compiler needs: an include with the commands and selectors, prototypes and a struct type for the header. Compiling decompiled source gives the original bytes.

| Source | Bytecode |
|---|---|
| `HEADER({ ... });` | the header; fields in word order, `.format` required |
| `void f(void) { ... }` | a node; commands and calls run in order |
| `switch (Selector)` as the whole body | a node with that selector |
| `switch` among other statements | a node of its own, `f_1`, called from `f` |
| `case Selector_Value:` | a branch; the last case gives the branch count, missing values are empty branches |
| `static inline void t(uint16_t a, ...)` | a `CallFunT` template; the parameters are the holes, each used once |
| `f();` | `CallSubC f` |
| `t(1, 2);` | `CallFunT t` |
| `CallSubC(0x1234);` | a call to an address where no node starts |
| `DConfJTabAbs(...)` | `DConfJTab` with the absolute bit |
| `const uint16_t x[] = { ... };` | data |

```c
#define SPEAKER 4

HEADER({
	.version = 0x0025,
	.hwid = { 0x0028, 0x002E },
	.mask_rom = 0x0801,
	.scal = {
		{ .def = { 0x2000, 0x2000 }, .min = { 0x1000, 0x1000 }, .max = { 0x3000, 0x3000 } },
		{ .def = { 0x2000, 0x2000 }, .min = { 0x1000, 0x1000 }, .max = { 0x3000, 0x3000 } },
	},
	.open = entry_open,
	.format = { 0x0002, 0x0016, 0x0001, 0x0004 },
});

static inline void set_volume(uint16_t level, uint16_t channel) {
	DSetVol(channel, level, 0x0000, 0x0000);
}

void entry_open(void) {
	AspQuery(0x0000);
	route();
	set_volume(0x4000, 0x0010);
	DConfJTabAbs(0x2003, 0x0006);
	switch (Volume) {
		case Volume_Step0:
			ASetAmpG(SPEAKER, 0x39);
			break;
	}
}

void route(void) {
	switch (Action) {
		case Action_PlaySpk:
		case Action_PlayWired:
			ASetAmpG(SPEAKER, 0x02);
			break;
		case Action_Record:
			break;
	}
}

const uint16_t data_0f69[] = { 0x0A14, 0x0403 };
```

Rules:

- Every case ends with `break`. There is no `default`: the bytecode has a branch per value.
- Arguments are constant expressions over numbers, `#define`, `enum` and `static const` values.
- Commands take a fixed number of arguments, except `DConfJTab` and the commands no script uses. PASIC commands take bytes.
- An entry point may be an address instead of a function.
- The only preprocessor line is an object-like `#define`.
- An item with an encoding C cannot express (unusual flags or argument counts, packed templates) is decompiled as data with its assembly in a comment. No known script has one.

## What does the assembly look like?

- One line per command, header field or data run; it maps one-to-one to the words.
- Only branch lengths and item counts are computed.
- `disassemble(script, { listing: true })` adds the address and words of every line as a comment; the listing still assembles.

## What about code that no entry point reaches?

- Every known script has nodes and templates that no entry point reaches: dead code the firmware never runs.
- The walk from the entry points decodes everything it reaches. Every call and entry point it meets goes to a decoded node.
- No call or entry point of the reached code names the dead code. Words that equal its addresses are command words (such as `ACtrlPPAm` `0x2483` in SL75), arguments or `DSetScal` values.
- The decoder still decodes it by sweeping the gaps. It takes a node together with the unknown nodes and templates it uses, only if all of them re-encode to the same words, fit in free words and look like real code.
- Words that do not decode stay data. In the known scripts that is only the trailing word of PMB8876.
