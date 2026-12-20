// Script images in and out: 16-bit little-endian words
export { decodeScript } from './bytecode/decode.js';
export { encodeScript } from './bytecode/encode.js';
export type {
	CallCommand,
	Command,
	DataItem,
	Item,
	NodeItem,
	OpCommand,
	Ref,
	Script,
	ScriptHeader,
	TemplateCallCommand,
	TemplateItem,
} from './bytecode/Script.js';

// Formats, opcodes and selectors
export {
	detectScriptFormat,
	type EntrySlot,
	type FormatWords,
	SCRIPT_FORMATS,
	ScriptFamily,
	type ScriptFormat,
	ScriptFormatId,
} from './format/ScriptFormat.js';
export { findOpcode, getOpcodeName, getOpcodeParams, Opcode } from './format/opcodes.js';
export { findSelector, findSelectorValue, type Selector } from './format/selectors.js';

// Assembly and the C-like language
export { assemble } from './asm/assemble.js';
export { disassemble, type DisassembleOptions } from './asm/disassemble.js';
export { compile } from './lang/compile.js';
export { decompile, type DecompileOptions } from './lang/decompile.js';
export { SourceError } from './SourceError.js';

// The interpreter
export {
	type ExecutedCommand,
	Interpreter,
	type InterpreterContext,
	type InterpreterOptions,
	type RunStatus,
	type SelectorValues,
	type TraceEvent,
} from './interpreter/Interpreter.js';
export { ExecutorVariant } from './interpreter/effects.js';
export { formatTraceEvent } from './interpreter/trace.js';

// Scripts in a fullflash
export { extractScript, findScripts, FLASH_BASE, type FoundScript } from './fullflash.js';
