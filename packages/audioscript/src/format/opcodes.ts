import { ScriptFamily } from '#src/format/ScriptFormat.js';

export enum Opcode {
	NoCmd = 0x00,
	PostFilt = 0x0C,
	SetVol = 0x0E,
	ASetAmpG = 0x11,
	ACtrlPPAm = 0x12,
	ACckCtrl = 0x13,
	ASwitMux = 0x14,
	ASetAdcSR = 0x15,
	ASetDacSR = 0x16,
	AConModeS = 0x17,
	ASetMuxI = 0x18,
	AMonoCtrl = 0x19,
	AStCtrl = 0x1A,
	AAdcCtrl = 0x1B,
	ADacCtrl = 0x1C,
	ASetVolt = 0x1D,
	AI2S_RX_C = 0x1E,
	AI2S_TX_C = 0x1F,
	DSetLevels = 0x21,
	DConfAux = 0x22,
	DSetVmPar = 0x23,
	DConfVBSy = 0x24,
	DConf2S = 0x25,
	DSetVol = 0x28,
	DSetScal = 0x29,
	DSetMicM = 0x2A,
	DConfJTab = 0x2B,
	DConfLib = 0x2C,
	DConfPcmA = 0x2D,
	DUser14 = 0x2E,
	DUser15 = 0x2F,
	WaitMS = 0x30,
	ExtLSMic = 0x31,
	Exit = 0x32,
	JTabReset = 0x33,
	ExtLS = 0x34,
	ExtMic = 0x35,
	JTabBank = 0x36,
	AspQuery = 0x37,
	AudioMute = 0x38,
	Op39 = 0x39,
	DAFE_VRX1 = 0x3A,
	DAFE_VRX2 = 0x3B,
	DAFE_VTX = 0x3C,
	DAFE_RING = 0x3D,
	CallFunT = 0x3E,
	CallSubC = 0x3F,
}

export const OPCODE_MAX = 0x3F;

// Names of the firmware name tables, audio_routing_get_command_name (EL71v45 a0510e0a); the rest from the executors
const NAMES = new Map<number, string>();
for (const [name, value] of Object.entries(Opcode)) {
	if (typeof value == 'number')
		NAMES.set(value, name);
}
for (let opcode = 0x01; opcode <= 0x0B; opcode++)
	NAMES.set(opcode, `FiltSet${opcode}`);

const OPCODES_BY_NAME = new Map<string, number>();
for (let opcode = 0; opcode <= OPCODE_MAX; opcode++)
	OPCODES_BY_NAME.set(getOpcodeName(opcode), opcode);

export function getOpcodeName(opcode: number): string {
	return NAMES.get(opcode) ?? `Op${opcode.toString(16).toUpperCase().padStart(2, '0')}`;
}

export function isOpcodeNamed(opcode: number): boolean {
	return NAMES.has(opcode);
}

export function findOpcode(name: string): number | undefined {
	return OPCODES_BY_NAME.get(name);
}

// PASIC commands take byte arguments; every script stores them packed, two per word
export function isOpcodePacked(opcode: number): boolean {
	return opcode >= Opcode.ASetAmpG && opcode <= Opcode.AI2S_TX_C;
}

// Parameter names; one entry per argument. DConfJTab and opcodes no script uses take any number of arguments.
// Counts follow every known script and the firmware executors; DConfPcmA differs between the families.
const PARAMS = new Map<number, string[]>([
	[Opcode.PostFilt, ['a0', 'a1']],
	[Opcode.SetVol, ['a0', 'a1']],
	[Opcode.ASetAmpG, ['path', 'code']],
	[Opcode.ACtrlPPAm, ['amp', 'mode', 'source']],
	[Opcode.ACckCtrl, ['level', 'modulation', 'duration']],
	[Opcode.ASwitMux, ['mux', 'value']],
	[Opcode.ASetAdcSR, ['rate']],
	[Opcode.ASetDacSR, ['rate']],
	[Opcode.AConModeS, ['mode']],
	[Opcode.ASetMuxI, ['input']],
	[Opcode.AMonoCtrl, ['value']],
	[Opcode.AStCtrl, ['value']],
	[Opcode.AAdcCtrl, ['value']],
	[Opcode.ADacCtrl, ['value']],
	[Opcode.ASetVolt, ['supply', 'value']],
	[Opcode.AI2S_RX_C, ['value']],
	[Opcode.AI2S_TX_C, ['value']],
	[Opcode.DSetLevels, ['a0', 'a1', 'a2']],
	[Opcode.DConfAux, ['a0', 'a1', 'a2', 'a3', 'a4', 'a5', 'a6']],
	[Opcode.DSetVmPar, ['a0', 'a1', 'a2', 'a3', 'a4', 'a5']],
	[Opcode.DConfVBSy, ['a0', 'a1', 'a2']],
	[Opcode.DConf2S, Array.from({ length: 23 }, (_, i) => `a${i}`)],
	[Opcode.DSetVol, ['a0', 'a1', 'a2', 'a3']],
	[Opcode.DSetScal, ['set']],
	[Opcode.DSetMicM, ['mode']],
	[Opcode.DConfLib, Array.from({ length: 14 }, (_, i) => `a${i}`)],
	[Opcode.DUser14, ['a0', 'a1']],
	[Opcode.DUser15, ['a0', 'a1', 'a2', 'a3']],
	[Opcode.WaitMS, ['ms']],
	[Opcode.ExtLSMic, ['on']],
	[Opcode.Exit, ['code']],
	[Opcode.JTabReset, ['entry']],
	[Opcode.ExtLS, ['on']],
	[Opcode.ExtMic, ['on']],
	[Opcode.JTabBank, ['bank']],
	[Opcode.AspQuery, ['value']],
	[Opcode.AudioMute, ['value']],
	[Opcode.Op39, ['a0']],
	[Opcode.DAFE_VRX1, ['value', 'mask']],
	[Opcode.DAFE_VRX2, ['value', 'mask']],
	[Opcode.DAFE_VTX, ['value', 'mask']],
	[Opcode.DAFE_RING, ['value', 'mask']],
]);
for (let opcode = 0x01; opcode <= 0x0A; opcode++)
	PARAMS.set(opcode, Array.from({ length: 10 }, (_, i) => `a${i}`));
PARAMS.set(0x0B, Array.from({ length: 11 }, (_, i) => `a${i}`));

export function getOpcodeParams(family: ScriptFamily, opcode: number): string[] | undefined {
	if (opcode == Opcode.DConfPcmA)
		return Array.from({ length: family == ScriptFamily.PMB8876 ? 4 : 8 }, (_, i) => `a${i}`);
	if (opcode == Opcode.NoCmd)
		return [];
	return PARAMS.get(opcode);
}

// A command word as the known scripts encode it: the default packing of the opcode, the absolute bit only on DConfJTab
// and the argument count of the opcode
export function isCanonicalCommand(family: ScriptFamily, opcode: number, count: number, packed: boolean,
	absolute: boolean): boolean {
	if (packed != isOpcodePacked(opcode) || absolute && opcode != Opcode.DConfJTab)
		return false;
	const params = getOpcodeParams(family, opcode);
	return params == null ? count > 0 : params.length == count;
}
