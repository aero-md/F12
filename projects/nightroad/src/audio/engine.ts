// Hôte de la synthèse moteur : AudioWorklet (thread audio) quand il existe, sinon
// ScriptProcessorNode (contexte non sécurisé, vieux navigateurs). Même DSP dans les deux cas.
import { EngineDsp } from './engine-dsp';

export interface EngineVoice {
	readonly output: AudioNode;
	/** Cibles de l'instant ; le DSP lisse lui-même. Aucune allocation. */
	set(rpm: number, load: number, vtec: number, limiter: number): void;
	dispose(): void;
}

const PROCESSOR = 'nightroad-engine';

/** Source du module de worklet : la classe EngineDsp sérialisée + un AudioWorkletProcessor minimal. */
function workletSource(): string {
	return `
const EngineDsp = (${EngineDsp.toString()});
class EngineProcessor extends AudioWorkletProcessor {
	static get parameterDescriptors() {
		return [
			{ name: 'rpm', defaultValue: 800, minValue: 0, maxValue: 20000, automationRate: 'k-rate' },
			{ name: 'load', defaultValue: 0, minValue: 0, maxValue: 1, automationRate: 'k-rate' },
			{ name: 'vtec', defaultValue: 0, minValue: 0, maxValue: 1, automationRate: 'k-rate' },
			{ name: 'limiter', defaultValue: 0, minValue: 0, maxValue: 1, automationRate: 'k-rate' },
		];
	}
	constructor() {
		super();
		this.dsp = new EngineDsp(sampleRate);
		this.alive = true;
		this.port.onmessage = (e) => { if (e.data === 'stop') this.alive = false; };
	}
	process(_inputs, outputs, p) {
		const out = outputs[0];
		const ch = out && out[0];
		if (ch) {
			this.dsp.process(ch, ch.length, p.rpm[0], p.load[0], p.vtec[0], p.limiter[0]);
			for (let c = 1; c < out.length; c++) out[c].set(ch);
		}
		return this.alive;
	}
}
registerProcessor('${PROCESSOR}', EngineProcessor);
`;
}

async function workletVoice(ctx: AudioContext): Promise<EngineVoice> {
	const url = URL.createObjectURL(new Blob([workletSource()], { type: 'text/javascript' }));
	try {
		await ctx.audioWorklet.addModule(url);
	} finally {
		URL.revokeObjectURL(url);
	}
	const node = new AudioWorkletNode(ctx, PROCESSOR, {
		numberOfInputs: 0,
		numberOfOutputs: 1,
		outputChannelCount: [1],
	});
	const param = (name: string) => {
		const p = node.parameters.get(name);
		if (!p) throw new Error(`[nightroad/audio] paramètre manquant : ${name}`);
		return p;
	};
	const rpm = param('rpm');
	const load = param('load');
	const vtec = param('vtec');
	const limiter = param('limiter');
	return {
		output: node,
		set(r, l, v, lim) {
			rpm.value = r;
			load.value = l;
			vtec.value = v;
			limiter.value = lim;
		},
		dispose() {
			node.port.postMessage('stop');
			node.disconnect();
		},
	};
}

function scriptVoice(ctx: AudioContext): EngineVoice {
	const dsp = new EngineDsp(ctx.sampleRate);
	const node = ctx.createScriptProcessor(1024, 0, 1);
	let rpm = 800;
	let load = 0;
	let vtec = 0;
	let limiter = 0;
	node.onaudioprocess = (e) => {
		const ch = e.outputBuffer.getChannelData(0);
		dsp.process(ch, ch.length, rpm, load, vtec, limiter);
	};
	return {
		output: node,
		set(r, l, v, lim) {
			rpm = r;
			load = l;
			vtec = v;
			limiter = lim;
		},
		dispose() {
			node.onaudioprocess = null;
			node.disconnect();
		},
	};
}

export async function createEngineVoice(ctx: AudioContext): Promise<EngineVoice> {
	if (ctx.audioWorklet && typeof AudioWorkletNode === 'function') {
		try {
			return await workletVoice(ctx);
		} catch (err) {
			console.warn('[nightroad] AudioWorklet indisponible, repli ScriptProcessor', err);
		}
	}
	return scriptVoice(ctx);
}
