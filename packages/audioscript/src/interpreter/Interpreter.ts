import { getDataWordCount } from '#src/bytecode/encode.js';
import {
	BRANCH_ITEMS_SHIFT,
	BRANCH_LENGTH_MASK,
	formatHex,
	WORD_ABSOLUTE,
	WORD_COUNT_MASK,
	WORD_OPCODE_SHIFT,
	WORD_PACKED,
	wordsFromBytes,
} from '#src/bytecode/words.js';
import { getOpcodeName, Opcode } from '#src/format/opcodes.js';
import {
	detectScriptFormat,
	findEntrySlot,
	getScalIndex,
	ScriptFormat,
	ScriptFormatId,
} from '#src/format/ScriptFormat.js';
import { findSelector, findSelectorValue } from '#src/format/selectors.js';
import { describeEffect, Execution, ExecutorVariant, getExecution, getExecutorVariant } from '#src/interpreter/effects.js';

export type SelectorValues = Record<string, number | string>;

export interface InterpreterContext {
	// By selector name; values by name or index, unset selectors are 0
	selectors?: SelectorValues;
	// EELITE calibration that DSetScal prefers to the header defaults: set 0 words 0-1, set 1 words 2-3
	calibration?: number[];
}

export type TraceEvent =
	| { type: 'select'; pc: number; depth: number; selector: number; value: number; branch: number; items: number }
	| { type: 'command'; pc: number; depth: number; opcode: number; args: number[]; template?: number; effect: string }
	| { type: 'call'; pc: number; depth: number; target: number }
	| { type: 'return'; depth: number; pc: number }
	| { type: 'suspend'; pc: number; depth: number; opcode: number }
	| { type: 'end' }
	| { type: 'exit'; pc: number; code: number }
	| { type: 'error'; pc: number; message: string };

export interface InterpreterOptions {
	trace?: (event: TraceEvent) => void;
	// Continue after WaitMS and ExtLSMic as the firmware does once the message is handled
	autoResume?: boolean;
}

export type RunStatus = 'end' | 'suspended' | 'exit' | 'error';

export interface ExecutedCommand {
	pc: number;
	opcode: number;
	args: number[];
}

interface Frame {
	pc: number;
	limit: number;
	counter: number;
}

const STACK_MAX = 64;
const JTAB_GROUP_SHIFT = 13;
const JTAB_STEP = 0x100;
const JTAB_BANK = 0x80;
const ARGS_MAX = 32;

class ScriptFault extends Error {
}

// Runs a script word by word as the firmware interpreter does, quirks included: audio_routing_interpret (EL71v45
// a051201e, CX75v25 a08dadc8), audio_routing_interpret_commands (EL71v45 a051137e, CX75v25 a08d9c94)
export class Interpreter {
	readonly format: ScriptFormat;
	readonly executor: ExecutorVariant;
	readonly commands: ExecutedCommand[] = [];

	// Firmware globals that survive between runs
	readonly jtabCounters = new Uint16Array(8);
	jtabBank = 0;
	// The node of selector 14 or 15 that PMB8875 remembers; runVolume reruns it where there is no volume entry
	private volumeNode?: number;

	// Selector numbers take 7 bits of the node word
	private selectors = new Uint8Array(128);
	private calibration?: number[];
	private pc = 0;
	private counter = 0;
	private limit = 0;
	private stack: Frame[] = [];
	private suspended = false;
	private status: RunStatus = 'end';
	// The executor's argument buffer is reused between commands; DSetScal set 1 reads stale words of it
	private readonly args = new Uint16Array(ARGS_MAX);

	private readonly words: Uint16Array;

	// data: the script image, 16-bit little-endian words
	constructor(data: Uint8Array, private readonly options: InterpreterOptions = {}) {
		const words = wordsFromBytes(data);
		this.words = words;
		const format = detectScriptFormat(words);
		if (format == null)
			throw new Error('not an audio script');
		this.format = format;
		this.executor = getExecutorVariant(format);
	}

	getEntryAddress(entry: string): number {
		const slot = findEntrySlot(this.format, entry);
		if (slot == null)
			throw new Error(`the script has no entry ${entry}, expected ${this.format.entries.map((slot) => slot.name).join(', ')}`);
		return this.words[slot.index];
	}

	setContext(context: InterpreterContext): void {
		this.selectors.fill(0);
		for (const [name, value] of Object.entries(context.selectors ?? {})) {
			const selector = /^(0x[0-9a-f]+|[0-9]+)$/i.test(name) ? Number(name) : findSelector(this.format.selectors, name);
			if (selector == null || selector >= this.selectors.length)
				throw new Error(`unknown selector ${name}`);
			const index = typeof value == 'number' ? value : findSelectorValue(this.format.selectors[selector], value);
			if (index == null)
				throw new Error(`unknown value ${value} of ${name}`);
			if (!Number.isInteger(index) || index < 0 || index > 0xFF)
				throw new Error(`value ${value} of ${name} out of range`);
			this.selectors[selector] = index;
		}
		const calibration = context.calibration;
		if (calibration != null && (calibration.length != 4 || calibration.some((word) => !Number.isInteger(word) || word < 0 || word > 0xFFFF)))
			throw new Error('the calibration is four words: set 0 words 0-1, set 1 words 2-3');
		this.calibration = calibration;
	}

	// Run an entry point (by name) or a node (by address) until it ends, exits or suspends
	run(entry: string | number, context: InterpreterContext = {}): RunStatus {
		this.setContext(context);
		const address = typeof entry == 'number' ? entry : this.getEntryAddress(entry);
		if (address < this.format.headerWords) {
			this.emit({ type: 'end' });
			return this.status = 'end';
		}
		this.pc = address;
		this.stack = [];
		this.suspended = false;
		return this.continueRun();
	}

	// What the firmware runs on the volume message: the volume entry point, or on S66, which has none, the node of
	// selector 14 or 15 that an earlier run went through, as audio_routing_get_volume_node (S66v34 a1021e74) gives it
	runVolume(context: InterpreterContext = {}): RunStatus {
		if (findEntrySlot(this.format, 'volume') != null)
			return this.run('volume', context);
		return this.run(this.volumeNode ?? 0, context);
	}

	resume(): RunStatus {
		if (this.status != 'suspended')
			throw new Error(`resume of a ${this.status} run`);
		return this.continueRun();
	}

	private continueRun(): RunStatus {
		try {
			for (;;) {
				const resuming = this.suspended;
				this.suspended = this.interpret(resuming);
				if (!this.suspended) {
					this.emit({ type: 'end' });
					return this.status = 'end';
				}
				if (!this.options.autoResume)
					return this.status = 'suspended';
			}
		} catch (error) {
			if (!(error instanceof ScriptFault))
				throw error;
			return this.status;
		}
	}

	getStatus(): RunStatus {
		return this.status;
	}

	private emit(event: TraceEvent): void {
		this.options.trace?.(event);
	}

	private fault(status: RunStatus, event: TraceEvent): never {
		this.emit(event);
		this.status = status;
		throw new ScriptFault();
	}

	private word(index: number): number {
		if (index < 0 || index >= this.words.length)
			this.fault('error', { type: 'error', pc: this.pc, message: `read of word ${formatHex(index)} outside the script` });
		return this.words[index];
	}

	private get depth(): number {
		return this.stack.length;
	}

	// audio_routing_interpret (EL71v45 a051201e)
	private interpret(resuming: boolean): boolean {
		let select = !resuming;
		do {
			if (select)
				this.selectBranch();
			select = true;
			this.popFinished();
			if (this.counter < this.limit && this.interpretCommands())
				return true;
		} while (this.stack.length != 0);
		return false;
	}

	// audio_routing_select_branch (EL71v45 a0511f8a)
	private selectBranch(): void {
		const node = this.pc;
		const word = this.word(node);
		const selector = word >> WORD_OPCODE_SHIFT;
		const branches = word & WORD_COUNT_MASK;
		if (this.format.id != ScriptFormatId.PMB8876 && (selector == 14 || selector == 15))
			this.volumeNode = node;
		const value = selector == 0 ? 0 : this.selectors[selector];
		// The firmware rejects only values above the branch count
		if (value > branches)
			this.fault('error', { type: 'error', pc: node, message: `selector ${selector} value ${value} above ${branches} branches` });
		let pc = node + 1;
		for (let i = 0; i < value; i++) {
			const header = this.word(pc);
			pc += header >> BRANCH_ITEMS_SHIFT == 0 ? 1 : header & BRANCH_LENGTH_MASK;
		}
		const items = this.word(pc) >> BRANCH_ITEMS_SHIFT;
		this.emit({ type: 'select', pc: node, depth: this.depth, selector, value, branch: pc, items });
		this.pc = pc + 1;
		this.limit = items;
		this.counter = 0;
	}

	private popFinished(): void {
		while (this.stack.length != 0 && this.limit == this.counter) {
			const frame = this.stack.pop()!;
			this.pc = frame.pc;
			this.limit = frame.limit;
			this.counter = frame.counter;
			this.emit({ type: 'return', depth: this.depth, pc: this.pc });
		}
	}

	// audio_routing_interpret_commands (EL71v45 a051137e); true when a command suspends the script
	private interpretCommands(): boolean {
		do {
			const pc = this.pc;
			const word = this.word(pc);
			const opcode = word >> WORD_OPCODE_SHIFT;
			const count = word & WORD_COUNT_MASK;
			const packed = (word & WORD_PACKED) != 0;
			const absolute = (word & WORD_ABSOLUTE) != 0;
			const dataWords = getDataWordCount(count, packed);

			if (opcode == Opcode.NoCmd) {
				// The firmware counts the item without moving to the next word
				this.counter++;
			} else if (opcode == Opcode.JTabReset) {
				this.counter++;
				for (let i = 0; i < this.format.jtabCounters; i++)
					this.jtabCounters[i] = 0;
				this.args[0] = 1;
				this.args[1] = this.word(pc + 1);
				this.pc = pc + dataWords + 1;
				if (this.execute(pc, Opcode.DConfJTab, 2, false))
					return true;
			} else if (opcode == Opcode.CallFunT) {
				this.counter++;
				const template = this.word(pc + 1);
				const positions = this.getOverridePositions(template);
				const templateOpcode = this.expandTemplate(template + 2, pc + 2, positions.list, packed, absolute);
				this.pc = pc + 2 + positions.count;
				const templateCount = this.word(template + 2) & WORD_COUNT_MASK;
				if (this.postProcess(pc, templateOpcode, absolute, templateCount, template))
					return true;
			} else if (opcode == Opcode.CallSubC) {
				this.counter++;
				if (this.stack.length == STACK_MAX)
					this.fault('error', { type: 'error', pc, message: 'call stack overflow' });
				this.stack.push({ pc: (pc + dataWords + 1) & 0xFFFF, limit: this.limit, counter: this.counter });
				this.pc = this.word(pc + 1);
				this.emit({ type: 'call', pc, depth: this.depth - 1, target: this.pc });
				return false;
			} else {
				this.counter++;
				this.decodeArgs(opcode, pc + 1, count, packed, absolute);
				this.pc = pc + dataWords + 1;
				if (this.postProcess(pc, opcode, absolute, count))
					return true;
			}
			this.popFinished();
		} while (this.counter < this.limit);
		return false;
	}

	private postProcess(pc: number, opcode: number, absolute: boolean, count: number, template?: number): boolean {
		let negate = false;
		if (opcode == Opcode.DSetScal) {
			this.getScal(pc, this.args[0]);
		} else if (opcode == Opcode.DConfJTab && this.format.hasJTabBank) {
			this.args[1] = this.args[1] + this.jtabBank;
			negate = absolute;
		} else if (opcode == Opcode.JTabBank && this.format.hasJTabBank) {
			if (this.args[0] == 0) {
				this.jtabBank = 0;
			} else if (this.args[0] == 1) {
				this.jtabBank = JTAB_BANK;
			} else {
				this.fault('error', { type: 'error', pc, message: `JTabBank ${this.args[0]}` });
			}
		}
		return this.execute(pc, opcode, this.getArgCount(opcode, count), negate, template);
	}

	private getArgCount(opcode: number, count: number): number {
		if (opcode == Opcode.DConfJTab)
			return count + 1;
		if (opcode == Opcode.DSetScal)
			return 2;
		return count;
	}

	// audio_routing_execute_command (EL71v45 a04b33e0); true when the command suspends the script
	private execute(pc: number, opcode: number, count: number, negate: boolean, template?: number): boolean {
		if (opcode == Opcode.DConfJTab && negate)
			this.args[0] = -this.args[0] & 0xFFFF;
		const args = Array.from(this.args.subarray(0, Math.min(count, ARGS_MAX)));
		this.commands.push({ pc, opcode, args });
		this.emit({ type: 'command', pc, depth: this.depth, opcode, args, template, effect: describeEffect(this.executor, opcode, args) });
		switch (getExecution(this.executor, opcode)) {
			case Execution.Exit:
				return this.fault('exit', { type: 'exit', pc, code: args[0] ?? 0 });
			case Execution.Suspend:
				this.emit({ type: 'suspend', pc, depth: this.depth, opcode });
				return true;
			case Execution.Reject:
				return this.fault('error', { type: 'error', pc, message: `the executor rejects ${getOpcodeName(opcode)}` });
			case Execution.Continue:
				return false;
		}
	}

	// audio_routing_decode_args (EL71v45 a05110e6)
	private decodeArgs(opcode: number, source: number, count: number, packed: boolean, absolute: boolean,
		read: (index: number) => number = (index) => this.word(index)): void {
		const args = this.args;
		if (opcode == Opcode.DConfJTab) {
			const first = read(source);
			args[0] = count;
			const group = first >> JTAB_GROUP_SHIFT;
			if (!absolute || !this.format.hasJTabBank) {
				args[1] = this.jtabCounters[group] + first;
				this.jtabCounters[group] = this.jtabCounters[group] + JTAB_STEP;
			} else {
				args[1] = first;
			}
			for (let i = 0; i < count - 1 && i + 2 < ARGS_MAX; i++)
				args[i + 2] = read(source + 1 + i);
			return;
		}
		if (packed) {
			for (let i = 0, w = 0; i < count && i + 1 < ARGS_MAX; i += 2, w++) {
				const value = read(source + w);
				args[i] = value >> 8;
				args[i + 1] = value & 0xFF;
			}
			return;
		}
		for (let i = 0; i < count && i < ARGS_MAX; i++)
			args[i] = read(source + i);
	}

	// audio_routing_get_override_positions (EL71v45 a05112f2): low mask word first, the list is zero-filled
	private getOverridePositions(template: number): { list: number[]; count: number } {
		const list = new Array<number>(32).fill(0);
		let count = 0;
		const low = this.word(template + 1);
		const high = this.word(template);
		for (let bit = 0; bit < 16; bit++) {
			if ((low >> bit & 1) != 0)
				list[count++] = bit;
		}
		for (let bit = 0; bit < 16; bit++) {
			if ((high >> bit & 1) != 0)
				list[count++] = bit + 16;
		}
		return { list, count };
	}

	// audio_routing_expand_template (EL71v45 a05111a0): merges template words and call words, then decodes the arguments
	private expandTemplate(header: number, call: number, positions: number[], packed: boolean, absolute: boolean): number {
		const word = this.word(header);
		const count = word & WORD_COUNT_MASK;
		const merged: number[] = [];
		let fixed = header + 1;
		let position = 0;
		if (!packed) {
			for (let i = 0; i < count; i++) {
				if (positions[position] == i) {
					position++;
					merged[i] = this.word(call++);
				} else {
					merged[i] = this.word(fixed++);
				}
			}
		} else {
			for (let i = 0, w = 0; i < count; i++, w++) {
				// The high byte never moves a pointer, only the low byte does, as in the firmware
				let high = fixed;
				if (positions[position] == i) {
					position++;
					high = call;
				}
				let value = this.word(high) & 0xFF00;
				i++;
				if (positions[position] == i) {
					position++;
					value |= this.word(call++) & 0xFF;
				} else {
					value |= this.word(fixed++) & 0xFF;
				}
				merged[w] = value;
			}
		}
		const opcode = word >> WORD_OPCODE_SHIFT;
		this.decodeArgs(opcode, 0, count, packed, absolute, (index) => merged[index] ?? 0);
		return opcode;
	}

	// audio_routing_get_volume (EL71v45 a0510d5c)
	private getScal(pc: number, set: number): void {
		const args = this.args;
		const words = this.words;
		const base = getScalIndex(this.format) + set * 6;
		const calibration = this.calibration;
		if (set > 1)
			this.fault('error', { type: 'error', pc, message: `DSetScal set ${set}` });
		if (calibration == null) {
			args[0] = words[base];
			args[1] = words[base + 1];
			return;
		}
		args[0] = calibration[set * 2];
		args[1] = calibration[set * 2 + 1];
		// Set 1 checks words 2-3 of the buffer instead of 0-1, as the firmware does
		const checked = set == 0 ? 0 : 2;
		if (args[checked] < words[base + 2] || words[base + 4] < args[checked])
			args[checked] = words[base];
		if (args[checked + 1] < words[base + 3] || words[base + 5] < args[checked + 1])
			args[checked + 1] = words[base + 1];
	}
}
