export interface Selector {
	name: string;
	values: string[];
}

function steps(count: number): string[] {
	return Array.from({ length: count }, (_, i) => `Step${i}`);
}

// Names of the firmware state tables (EL71v45 a0511688, CX75v25 a08d9ff8)
export const PMB8876_SELECTORS: Selector[] = [
	{ name: 'Indep', values: [] },
	{ name: 'TestMode', values: ['None', 'Mic', 'Speaker', 'Receiver', 'MicLs'] },
	{ name: 'Action', values: ['PlaySpk', 'PlayWired', 'PlayBTSCO', 'PlaySpWrd', 'PlaySpkBT', 'PlayBTSBC', 'Record',
		'RecordWrd', 'Record BT'] },
	{ name: 'Format', values: ['None', 'Call', 'AMR', 'VIDEO', 'SSE160', 'SSE161', 'SSE320', 'SSE321', 'ADPCM0', 'ADPCM1',
		'PCM0', 'PCM1', 'SRTDSP', 'SRTDSPMIX', 'SRTPWM', 'SRTPWMMIX', 'SRTDSPPWM', 'VR', 'VRTrain'] },
	{ name: 'MMiOpt', values: ['StddHand', 'AltHand', 'StdHdsfre', 'AltHdsfre'] },
	{ name: 'WiredAcc', values: ['None', 'CK_Comf', 'CK_port', 'CK_Easy', 'Lnfit', 'CK_Pr_BT', 'CK_Cmf_Vc', 'HsetMono',
		'HsetSt', 'TTY_Ext', 'TTY', 'HsetFM', 'MP3Play', 'Comf_2', 'Voice_2', 'Lnfit_DSP', 'Lnfit_2', 'Lft_DSP_2',
		'MobSound'] },
	{ name: 'BT_Acc', values: ['None', 'CkitBT', 'CkitBTDSP', 'CkitProf', 'HsetBT', 'HsetBTR65', 'HsetBTSt'] },
	{ name: 'ASP', values: ['ASP_ON', 'ASP_OFF'] },
	{ name: 'PROV_ID', values: ['ROW', 'KPN', 'NeoChina'] },
	{ name: 'Volume', values: steps(16) },
	{ name: 'SMVoice', values: ['Freq08', 'Freq11', 'Freq12', 'Freq16', 'Freq22', 'Freq24', 'Freq32', 'Freq44',
		'Freq48'] },
	{ name: 'AudioMute', values: ['None', 'Uplink', 'UplinkSt', 'Dwnlink', 'All'] },
	{ name: 'AudioVis', values: ['Bypass', '1band', 'Multiband'] },
	{ name: 'Equalizer', values: ['Bypass', 'EqSet1', 'EqSet2', 'EqSet3', 'EqSet4'] },
	{ name: '3DAudio', values: ['Bypass', '3DSet1', '3DSet2', '3DSet3', '3DSet4'] },
	{ name: 'SampleChn', values: ['Mono', 'Stereo', 'DualMR', 'DualML'] },
];

export const PMB8875_SELECTORS: Selector[] = [
	{ name: 'Indep', values: [] },
	{ name: 'WiredAcc', values: ['None', 'CK_Comf', 'CK_port', 'CK_Easy', 'Lnfit', 'CK_Pr_BT', 'CK_Cmf_Vc', 'HsetMono',
		'HsetSt', 'TTY_Ext', 'TTY', 'HsetFM', 'MP3Play', 'Wired13', 'Wired14', 'Lnfit_DSP', 'Lnfit_2', 'Lft_DSP_2',
		'MSS'] },
	{ name: 'BT_Acc', values: ['None', 'Ckit_BT', 'CkitBTDSP', 'Ckit_Prof', 'HsetBT', 'HsetBTR65', 'HsetBTSt'] },
	{ name: 'ClipAcc', values: ['None', 'LED', 'EMO'] },
	{ name: 'MMiOpt', values: ['StddHand', 'AltHand', 'StdHdsfre', 'AltHdsfre'] },
	{ name: 'DL_Dest', values: ['None', 'Speaker', 'BT', 'Wire', 'Spk+BT', 'Spk+Wr', 'Spk+BT+Wr', 'BT+Wr'] },
	{ name: 'DL_PCM0_S', values: ['None', 'MP3-AAC', 'TTS', 'SYN_ADPCM', 'MP3AAC-SR'] },
	{ name: 'UL_Source', values: ['None', 'IntMic', 'ExtMic', 'BTMic'] },
	{ name: 'AudioMode', values: ['None', 'Call', 'VoiceRec', 'Ringing', 'DTMF_Only', 'VM_Only', 'Video'] },
	{ name: 'VoiceMemo', values: ['None', 'RecAmr', 'RecFr', 'PlayAmr', 'PlayFr'] },
	{ name: 'AnalogS', values: ['None', 'FM-Radio', 'SndChip'] },
	{ name: 'MicMute', values: ['MuteOn', 'MuteOff'] },
	{ name: 'Slider', values: ['Open', 'Close'] },
	{ name: 'TestMode', values: ['None', 'Mic', 'Speaker', 'Receiver', 'MicRec'] },
	{ name: 'VolSpeech', values: steps(5) },
	{ name: 'VolPlayer', values: steps(15) },
	{ name: 'SMVoice', values: ['VB08', 'VB16'] },
	{ name: 'SMPCM0', values: ['PCM0-P08', 'PCM0-P11', 'PCM0-P12', 'PCM0-P16', 'PCM0-P22', 'PCM0-P24', 'PCM0-P32',
		'PCM0-P44', 'PCM0-P48'] },
	{ name: 'ChnVoice', values: ['Voice', 'Binaural'] },
	{ name: 'ChnPCM0', values: ['Mono', 'Stereo'] },
	{ name: 'ASP', values: ['ASP_ON', 'ASP_OFF', 'ASP_FORCE'] },
	{ name: 'PROV_ID', values: ['ROW', 'KPN', 'NeoChina'] },
];

export function toIdentifier(text: string): string {
	const identifier = text.replace(/[^A-Za-z0-9_]/g, '_');
	return /^[0-9]/.test(identifier) ? `_${identifier}` : identifier;
}

// By the name as the firmware writes it or as an identifier
export function findSelector(selectors: Selector[], name: string): number | undefined {
	const index = selectors.findIndex((selector) => selector.name == name || toIdentifier(selector.name) == name);
	return index < 0 ? undefined : index;
}

export function findSelectorValue(selector: Selector, name: string): number | undefined {
	const index = selector.values.findIndex((value) => value == name || toIdentifier(value) == name);
	return index < 0 ? undefined : index;
}
