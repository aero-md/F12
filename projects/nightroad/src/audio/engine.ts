// Hôte de la synthèse moteur : AudioWorklet (thread audio) quand il existe, sinon
// ScriptProcessorNode (contexte non sécurisé, vieux navigateurs). Même DSP dans les deux cas :
// un EngineBank (deux EngineDsp, fondu enchaîné quand l'architecture du moteur change).
import { EngineBank, EngineDsp, type EngineParams } from './engine-dsp';

export interface EngineVoice {
	readonly output: AudioNode;
	/** Cibles de l'instant (régime, charge, architecture, turbo, dosages) ; le DSP lisse lui-même. Aucune allocation. */
	set(p: Readonly<EngineParams>): void;
	dispose(): void;
}

const PROCESSOR = 'nightroad-engine';

/** Paramètres du worklet : nom, défaut, min, max. L'ordre n'a pas d'importance. */
const PARAMS: readonly (readonly [keyof EngineParams, number, number, number])[] = [
	['ready', 0, 0, 1],
	['rpm', 800, 0, 20000],
	['load', 0, 0, 1],
	['vtec', 0, 0, 1],
	['limiter', 0, 0, 1],
	['idleRpm', 800, 100, 5000],
	['redlineRpm', 8200, 1000, 20000],
	['cylinders', 4, 2, 16],
	['flat', 0, 0, 1],
	['turbo', 0, 0, 1],
	['boost', 0, 0, 1],
	['dumpSeq', 0, 0, 1000],
	['dumpAmt', 0, 0, 1],
	['level', 1, 0, 4],
	['bright', 1, 0, 4],
	['bass', 1, 0, 4],
	['metal', 1, 0, 4],
	['burble', 1, 0, 4],
	['whistle', 1, 0, 4],
	['pssh', 1, 0, 4],
];

function defaults(): EngineParams {
	const p = {} as Record<string, number>;
	for (const [name, def] of PARAMS) p[name] = def;
	return p as unknown as EngineParams;
}

/** Source du module de worklet : les classes sérialisées + un AudioWorkletProcessor minimal. */
function workletSource(): string {
	const descriptors = PARAMS.map(([name, defaultValue, minValue, maxValue]) => ({
		name,
		defaultValue,
		minValue,
		maxValue,
		automationRate: 'k-rate',
	}));
	return `
const EngineDsp = (${EngineDsp.toString()});
const EngineBank = (${EngineBank.toString()});
const DESCRIPTORS = ${JSON.stringify(descriptors)};
class EngineProcessor extends AudioWorkletProcessor {
	static get parameterDescriptors() {
		return DESCRIPTORS;
	}
	constructor() {
		super();
		this.bank = new EngineBank(sampleRate, EngineDsp);
		this.prm = {};
		for (const d of DESCRIPTORS) this.prm[d.name] = d.defaultValue;
		this.alive = true;
		this.port.onmessage = (e) => { if (e.data === 'stop') this.alive = false; };
	}
	process(_inputs, outputs, p) {
		const out = outputs[0];
		const ch = out && out[0];
		if (ch) {
			const prm = this.prm;
			for (let i = 0; i < DESCRIPTORS.length; i++) {
				const name = DESCRIPTORS[i].name;
				prm[name] = p[name][0];
			}
			this.bank.process(ch, ch.length, prm);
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
	const params = PARAMS.map(([name]) => {
		const p = node.parameters.get(name);
		if (!p) throw new Error(`[nightroad/audio] paramètre manquant : ${name}`);
		return p;
	});
	const last = new Float64Array(PARAMS.length).fill(Number.NaN);
	return {
		output: node,
		set(p) {
			for (let i = 0; i < PARAMS.length; i++) {
				const v = p[PARAMS[i][0]];
				if (v !== last[i]) {
					last[i] = v;
					params[i].value = v;
				}
			}
		},
		dispose() {
			node.port.postMessage('stop');
			node.disconnect();
		},
	};
}

function scriptVoice(ctx: AudioContext): EngineVoice {
	const bank = new EngineBank(ctx.sampleRate, EngineDsp);
	const node = ctx.createScriptProcessor(1024, 0, 1);
	const prm = defaults();
	node.onaudioprocess = (e) => {
		const ch = e.outputBuffer.getChannelData(0);
		bank.process(ch, ch.length, prm);
	};
	return {
		output: node,
		set(p) {
			for (let i = 0; i < PARAMS.length; i++) {
				const k = PARAMS[i][0];
				prm[k] = p[k];
			}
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
