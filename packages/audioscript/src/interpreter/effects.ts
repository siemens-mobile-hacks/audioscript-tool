import { formatHex } from '#src/bytecode/words.js';
import { Opcode } from '#src/format/opcodes.js';
import { ScriptFormat, ScriptFormatId } from '#src/format/ScriptFormat.js';

// What the executor of a variant does with a command
export function describeEffect(variant: ExecutorVariant, opcode: number, args: number[]): string {
	const a = (i: number) => formatHex(args[i] ?? 0);
	const b = (i: number) => formatHex((args[i] ?? 0) & 0xFF, 2);
	// The firmware posts a message for 0 or 1 and ignores other values
	const message = (off: string, on: string) => {
		if (args[0] == 0)
			return `message ${off}`;
		if (args[0] == 1)
			return `message ${on}`;
		return 'ignored';
	};
	const dsp = (command: number, count: number) =>
		`DSP command ${command} (${args.slice(0, count).map((arg) => formatHex(arg)).join(', ')})`;

	if (variant == ExecutorVariant.PMB8875_SESSION) {
		if (opcode >= 0x01 && opcode <= 0x0A)
			return `store filter coefficient set ${opcode} (10 words)`;
		if (opcode == 0x0B)
			return 'store filter coefficient set 11 (11 words)';
		if (opcode == 0x0D || opcode == 0x0F)
			return 'ignored';
	}

	switch (opcode) {
		case Opcode.PostFilt:
			return `apply filter sets (${a(0)}, ${a(1)})`;
		case Opcode.SetVol:
			return `audio session volume (${a(0)}, ${a(1)})`;
		case Opcode.ASetAmpG:
			if ((args[0] ?? 0) == 0 && args[1] != 0x39)
				return `store ringer gain ${b(1)} (path 0 is written by the player)`;
			return `PASIC_SetAmplifierGain(path ${b(0)}, code ${b(1)})`;
		case Opcode.ACtrlPPAm:
			return `PASIC_ControlPushPullAmplifier(${b(0)}, ${b(1)}, ${b(2)})`;
		case Opcode.ACckCtrl:
			return `PASIC_ClickControl(level ${b(0)}, modulation ${a(1)}, duration ${a(2)})`;
		case Opcode.ASwitMux:
			return `PASIC_SwitchMux(mux ${b(0)}, ${b(1)})`;
		case Opcode.ASetAdcSR:
			return `PASIC_SetAdcSampleRate(${b(0)})`;
		case Opcode.ASetDacSR:
			return `PASIC_SetDacSampleRate(${b(0)})`;
		case Opcode.AConModeS:
			return `PASIC_ConfigureStereoMode(${b(0)})`;
		case Opcode.ASetMuxI:
			return `PASIC_SetMuxInput(${b(0)})`;
		case Opcode.AMonoCtrl:
			return `PASIC_MonoControl(${b(0)})`;
		case Opcode.AStCtrl:
			return `PASIC_StereoControl(${b(0)})`;
		case Opcode.AAdcCtrl:
			return `PASIC_AdcControl(${b(0)})`;
		case Opcode.ADacCtrl:
			return `PASIC_DacControl(${b(0)})`;
		case Opcode.ASetVolt:
			return `PASIC_SetVoltage(supply ${b(0)}, ${b(1)})`;
		case Opcode.AI2S_RX_C:
			return `PASIC_I2sRxControl(${b(0)})`;
		case Opcode.AI2S_TX_C:
			return `PASIC_I2sTxControl(${b(0)})`;
		case Opcode.DSetLevels:
			return `store SRT tone levels (${a(0)}, ${a(1)}, ${a(2)})`;
		case Opcode.DConfAux:
			return dsp(25, 7);
		case Opcode.DSetVmPar:
			return `store voice memo parameters (${args.slice(0, 6).map((arg) => formatHex(arg)).join(', ')})`;
		case Opcode.DConfVBSy:
			return dsp(36, 3);
		case Opcode.DConf2S:
			return dsp(37, args.length);
		case Opcode.DSetVol:
			return dsp(40, 4);
		case Opcode.DSetScal:
			return dsp(41, 2);
		case Opcode.DSetMicM:
			return dsp(42, 1);
		case Opcode.DConfJTab:
			return `DSP command 43 (count ${formatHex(args[0] ?? 0)}, ${args.slice(1).map((arg) => formatHex(arg)).join(', ')})`;
		case Opcode.DConfLib:
			return dsp(44, 14);
		case Opcode.DConfPcmA:
			return dsp(45, 4);
		case Opcode.DUser14:
			return dsp(50, 2);
		case Opcode.DUser15:
			return dsp(49, 4);
		case Opcode.WaitMS:
			return `wait ${args[0] ?? 0} ms (message 0x1644), suspend`;
		case Opcode.ExtLSMic:
			return `${message('0x1650', '0x1651')}, suspend`;
		case Opcode.ExtLS:
			return message('0x164D', '0x164C');
		case Opcode.ExtMic:
			return message('0x164F', '0x164E');
		case Opcode.JTabBank:
			if (variant != ExecutorVariant.PMB8876)
				return 'ignored';
			return `DConfJTab bank ${args[0] == 0 ? '0x00' : '0x80'}`;
		case Opcode.AspQuery:
			if (variant == ExecutorVariant.PMB8876)
				return 'ignored';
			if (args[0] == 0 || args[0] == 1)
				return `post-filter flag ${args[0] * 8}`;
			return 'ignored';
		case Opcode.Exit:
			return variant == ExecutorVariant.PMB8876 ? `fatal pickoff, exit code ${a(0)}` :
				`non-fatal pickoff, exit code ${a(0)}`;
		case Opcode.AudioMute:
			return `audio session mute ${b(0)}`;
		case Opcode.Op39:
			return 'ignored';
		case Opcode.DAFE_VRX1:
		case Opcode.DAFE_VRX2:
		case Opcode.DAFE_VTX:
		case Opcode.DAFE_RING:
			return `dsp_update_afe_register(${opcode - Opcode.DAFE_VRX1 + 3}, value ${a(0)}, mask ${a(1)})`;
		default:
			return 'not handled by the executor';
	}
}

export enum Execution {
	Continue = 'continue',
	// The executor returns 1: the interpreter saves its state and resumes on the next message
	Suspend = 'suspend',
	// A fatal pickoff
	Exit = 'exit',
	Reject = 'reject',
}

export enum ExecutorVariant {
	// audio_routing_execute_command (EL71v45 a04b33e0)
	PMB8876 = 'PMB8876',
	// The PMB8875_SESSION format, CX75 and M75, with audio session commands: audio_script_exec_cmd (CX75v25 a08282e4)
	PMB8875_SESSION = 'PMB8875_SESSION',
	// Other PMB8875 scripts: audio_script_exec_cmd (CF75v23 a07de0f8)
	PMB8875 = 'PMB8875',
}

export function getExecutorVariant(format: ScriptFormat): ExecutorVariant {
	switch (format.id) {
		case ScriptFormatId.PMB8876:
			return ExecutorVariant.PMB8876;
		case ScriptFormatId.PMB8875_SESSION:
			return ExecutorVariant.PMB8875_SESSION;
		default:
			return ExecutorVariant.PMB8875;
	}
}

export function getExecution(variant: ExecutorVariant, opcode: number): Execution {
	if (opcode >= Opcode.ASetAmpG && opcode <= Opcode.AI2S_TX_C || opcode >= Opcode.DSetLevels && opcode <= Opcode.DConf2S)
		return Execution.Continue;
	if (opcode >= Opcode.DSetVol && opcode <= Opcode.DConfPcmA)
		return Execution.Continue;
	switch (opcode) {
		case Opcode.WaitMS:
		case Opcode.ExtLSMic:
			return Execution.Suspend;
		case Opcode.ExtLS:
		case Opcode.ExtMic:
			return Execution.Continue;
		// A fatal pickoff on PMB8876, a non-fatal one on PMB8875 where the script goes on
		case Opcode.Exit:
			return variant == ExecutorVariant.PMB8876 ? Execution.Exit : Execution.Continue;
	}
	switch (variant) {
		case ExecutorVariant.PMB8876:
			if (opcode == Opcode.DUser14 || opcode == Opcode.DUser15 || opcode == Opcode.JTabBank ||
				opcode == Opcode.AspQuery || opcode >= Opcode.DAFE_VRX1 && opcode <= Opcode.DAFE_RING)
				return Execution.Continue;
			return Execution.Reject;
		case ExecutorVariant.PMB8875_SESSION:
			// Session commands suspend once the audio session has answered; AudioMute only in one state
			if (opcode == Opcode.PostFilt || opcode == Opcode.SetVol)
				return Execution.Suspend;
			if (opcode >= 0x01 && opcode <= 0x0B || opcode == 0x0D || opcode == 0x0F || opcode == Opcode.AspQuery ||
				opcode == Opcode.AudioMute || opcode == Opcode.Op39)
				return Execution.Continue;
			return Execution.Reject;
		case ExecutorVariant.PMB8875:
			return opcode == Opcode.JTabBank ? Execution.Continue : Execution.Reject;
	}
}
