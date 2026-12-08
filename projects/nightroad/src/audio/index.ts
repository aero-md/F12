// Point d'entrée du son (zone « cockpit ») : main.ts importe `createAudio`.
// WebAudio, synthèse pure : aucun fichier audio. Tous les nœuds sont créés une fois dans start() ;
// update() ne fait que poser des cibles sur des AudioParam (aucune allocation par frame).
import { registerTune } from '../core/tune';
import type { Audio, CarSpecs, CarState, CreateAudio } from '../core/types';
import { fillBrown, fillCrickets, fillGravelPings, fillGravelSpray, fillPink, fillWhite, rng } from './buffers';
import { createEngineVoice, type EngineVoice } from './engine';
import {
	ENGINE_SOUNDS,
	GRAVEL,
	TURBO,
	engineKind,
	engineTargets,
	grassLevel,
	gravelContact,
	gravelMix,
	newEngineTargets,
	newGravelContact,
	newGravelMix,
	newTurboState,
	rollLevel,
	squealLevel,
	stepFade,
	stepTurbo,
	thudLevel,
	windLevel,
} from './mix';

/** Durée du creux de charge à chaque passage de rapport montant, s. */
const SHIFT_TIME = 0.17;

/* Dosages par caractère moteur, réglables en direct avec ?tune. */
const LEVEL = [0, 2, 0.01] as const;
const AMOUNT = [0, 2.5, 0.01] as const;
registerTune('Son · Civic (4 en ligne VTEC)', ENGINE_SOUNDS.i4, { level: LEVEL, bright: [0.4, 1.8, 0.01], bass: AMOUNT });
registerTune('Son · BMW (6 en ligne)', ENGINE_SOUNDS.i6, {
	level: LEVEL,
	bright: [0.4, 1.8, 0.01],
	bass: AMOUNT,
	metal: AMOUNT,
});
registerTune('Son · Porsche (flat-6 turbo)', ENGINE_SOUNDS.flat6, {
	level: LEVEL,
	bright: [0.4, 1.8, 0.01],
	bass: AMOUNT,
	burble: AMOUNT,
	whistle: AMOUNT,
	pssh: AMOUNT,
	psshShift: [0, 1, 0.01],
});
registerTune('Son · Gravier', GRAVEL, {
	level: [0, 3, 0.01],
	bright: [0.3, 2.5, 0.01],
	density: [0, 2, 0.01],
	metal: [0, 3, 0.01],
	fadeIn: [0.02, 1, 0.01],
	fadeOut: [0.02, 1.5, 0.01],
});
registerTune('Son · Turbo (pression)', TURBO, {
	spoolStart: [0, 0.8, 0.01],
	spoolFull: [0.1, 1, 0.01],
	lagUp: [0.05, 3, 0.01],
	lagDown: [0.05, 2, 0.01],
	dumpTau: [0.01, 0.5, 0.005],
	dumpMin: [0, 1, 0.01],
});

/** Cible lissée sur un AudioParam, qui ne réécrit que si la valeur bouge vraiment. */
class Glide {
	private last = NaN;
	constructor(
		private readonly ctx: BaseAudioContext,
		readonly param: AudioParam,
		private readonly tau: number,
		private readonly eps = 1e-4,
	) {}
	to(v: number): void {
		if (Math.abs(v - this.last) < this.eps) return;
		this.last = v;
		this.param.setTargetAtTime(v, this.ctx.currentTime, this.tau);
	}
}

function buffer(ctx: BaseAudioContext, seconds: number, channels = 1): AudioBuffer {
	return ctx.createBuffer(channels, Math.max(1, Math.round(seconds * ctx.sampleRate)), ctx.sampleRate);
}

function filled(ctx: BaseAudioContext, seconds: number, fill: (d: Float32Array) => void): AudioBuffer {
	const b = buffer(ctx, seconds);
	const d = new Float32Array(b.length);
	fill(d);
	b.copyToChannel(d, 0);
	return b;
}

/** Réponse impulsionnelle d'une petite réverbération de plein air (parois rocheuses, arbres). */
function reverbIr(ctx: BaseAudioContext, seconds: number): AudioBuffer {
	const b = buffer(ctx, seconds, 2);
	const sr = ctx.sampleRate;
	for (let c = 0; c < 2; c++) {
		const r = rng(91 + c * 7);
		const d = new Float32Array(b.length);
		for (let i = 0; i < d.length; i++) {
			const t = i / sr;
			// Premières réflexions éparses, puis queue diffuse qui s'éteint.
			const early = t < 0.09 && r() < 0.004 ? (r() * 2 - 1) * 1.4 : 0;
			d[i] = early + (r() * 2 - 1) * Math.exp(-t / 0.28) * Math.min(1, t / 0.012);
		}
		b.copyToChannel(d, c);
	}
	return b;
}

class Mixer {
	readonly sources: AudioScheduledSourceNode[] = [];
	private readonly master: Glide;
	private readonly pause: GainNode;
	readonly bus: GainNode;
	private readonly verbSend: GainNode;

	/* Moteur. */
	private voice: EngineVoice | null = null;
	private readonly engineGain: GainNode;
	private readonly engineLevel: Glide;
	private readonly eng = newEngineTargets();
	private readonly turbo = newTurboState();
	private prevGear = 1;
	private shiftT = 0;

	/* Pneus, vent. */
	private readonly squeal: Glide;
	private readonly squealF1: Glide;
	private readonly squealF2: Glide;
	private readonly roll: Glide;
	private readonly rollF: Glide;
	private readonly gravelRoll: Glide;
	private readonly gravelRollF: Glide;
	private readonly spray: Glide;
	private readonly spray2: Glide;
	private readonly sprayRate: Glide;
	private readonly sprayRate2: Glide;
	private readonly sprayLp: Glide;
	private readonly gravelMetal: Glide;
	private readonly gContact = newGravelContact();
	private readonly gMix = newGravelMix();
	private gravelCov = 0;
	private gravelSlip = 0;
	private readonly grass: Glide;
	private readonly wind: Glide;
	private readonly windF: Glide;
	private readonly gust: Glide;
	private readonly amb: Glide;

	/* Ponctuels. */
	private readonly thudGain: GainNode;
	private readonly thudNoise: GainNode;
	private readonly thudOsc: OscillatorNode;
	private readonly tickGain: GainNode;
	private lastThud = -1;
	private lastThudLevel = 0;
	private highBeam: boolean | null = null;

	private suspendTimer = 0;
	private paused = false;

	constructor(private readonly ctx: AudioContext) {
		const sr = ctx.sampleRate;
		const loopSrc = (buf: AudioBuffer, offset = 0) => {
			const s = ctx.createBufferSource();
			s.buffer = buf;
			s.loop = true;
			s.start(0, offset % buf.duration);
			this.sources.push(s);
			return s;
		};
		const osc = (type: OscillatorType, freq: number) => {
			const o = ctx.createOscillator();
			o.type = type;
			o.frequency.value = freq;
			o.start();
			this.sources.push(o);
			return o;
		};
		const gain = (v: number) => {
			const g = ctx.createGain();
			g.gain.value = v;
			return g;
		};
		const filter = (type: BiquadFilterType, f: number, q: number) => {
			const b = ctx.createBiquadFilter();
			b.type = type;
			b.frequency.value = f;
			b.Q.value = q;
			return b;
		};

		/* Chaîne de sortie : bus → compresseur → volume → pause → haut-parleurs. */
		this.bus = gain(1);
		const comp = ctx.createDynamicsCompressor();
		comp.threshold.value = -12;
		comp.knee.value = 8;
		comp.ratio.value = 3.5;
		comp.attack.value = 0.004;
		comp.release.value = 0.25;
		const master = gain(0);
		this.pause = gain(1);
		this.bus.connect(comp).connect(master).connect(this.pause).connect(ctx.destination);
		this.master = new Glide(ctx, master.gain, 0.06);

		const verb = ctx.createConvolver();
		verb.buffer = reverbIr(ctx, 1.1);
		this.verbSend = gain(0.1);
		this.verbSend.connect(verb).connect(this.bus);

		/* Tampons. */
		const white = filled(ctx, 2.3, (d) => fillWhite(d, 11));
		const pink = filled(ctx, 3.7, (d) => fillPink(d, 23));
		const brown = filled(ctx, 2.9, (d) => fillBrown(d, 37));
		const sprayA = filled(ctx, 2.3, (d) => fillGravelSpray(d, sr, 41));
		const sprayB = filled(ctx, 3.1, (d) => fillGravelSpray(d, sr, 59, 1.3));
		const pings = filled(ctx, 5.3, (d) => fillGravelPings(d, sr, 73));

		/* Moteur : la voix arrive plus tard (chargement du worklet). */
		this.engineGain = gain(0);
		this.engineGain.connect(this.bus);
		this.engineGain.connect(this.verbSend);
		this.engineLevel = new Glide(ctx, this.engineGain.gain, 0.05);

		/* Crissement : bruit blanc dans deux bandes étroites qui vibrent. */
		const squealGain = gain(0);
		const bp1 = filter('bandpass', 980, 11);
		const bp2 = filter('bandpass', 2050, 13);
		const sq = loopSrc(white, 0.3);
		sq.connect(bp1).connect(squealGain);
		sq.connect(bp2).connect(squealGain);
		const lfo1 = gain(55);
		const lfo2 = gain(110);
		osc('sine', 5.3).connect(lfo1).connect(bp1.frequency);
		osc('triangle', 3.7).connect(lfo2).connect(bp2.frequency);
		squealGain.connect(this.bus);
		squealGain.connect(this.verbSend);
		this.squeal = new Glide(ctx, squealGain.gain, 0.05);
		this.squealF1 = new Glide(ctx, bp1.frequency, 0.1, 2);
		this.squealF2 = new Glide(ctx, bp2.frequency, 0.1, 2);

		/* Roulement : bruit brun passe-bas. */
		const rollGain = gain(0);
		const rollLp = filter('lowpass', 200, 0.6);
		loopSrc(brown).connect(rollLp).connect(rollGain).connect(this.bus);
		this.roll = new Glide(ctx, rollGain.gain, 0.08);
		this.rollF = new Glide(ctx, rollLp.frequency, 0.1, 2);

		/* Gravier : crépitement dont la densité suit la vitesse. */
		/* Gravier : chuintement du gravier qui roule (rose, large bande dans le bas-médium) + pluie de
		   gravillons projetés (rafales d'impacts large bande, deux couches) + cailloux contre la
		   carrosserie (rares, métalliques). Filtres larges : jamais de bande étroite. */
		const rollGainG = gain(0);
		const rollBp = filter('bandpass', 450, 0.45);
		loopSrc(pink, 1.7).connect(rollBp).connect(filter('lowpass', 1600, 0.5)).connect(rollGainG).connect(this.bus);
		this.gravelRoll = new Glide(ctx, rollGainG.gain, 0.05);
		this.gravelRollF = new Glide(ctx, rollBp.frequency, 0.1, 5);
		const sprayLp = filter('lowpass', 3500, 0.5);
		sprayLp.connect(filter('highpass', 110, 0.6)).connect(this.bus);
		const sGain = gain(0);
		const sSrc = loopSrc(sprayA);
		sSrc.connect(sGain).connect(sprayLp);
		const sGain2 = gain(0);
		const sSrc2 = loopSrc(sprayB, 1.3);
		sSrc2.connect(sGain2).connect(sprayLp);
		this.spray = new Glide(ctx, sGain.gain, 0.05);
		this.spray2 = new Glide(ctx, sGain2.gain, 0.05);
		this.sprayRate = new Glide(ctx, sSrc.playbackRate, 0.2, 0.01);
		this.sprayRate2 = new Glide(ctx, sSrc2.playbackRate, 0.2, 0.01);
		this.sprayLp = new Glide(ctx, sprayLp.frequency, 0.1, 5);
		const metalGain = gain(0);
		loopSrc(pings, 0.6).connect(metalGain).connect(this.bus);
		metalGain.connect(this.verbSend);
		this.gravelMetal = new Glide(ctx, metalGain.gain, 0.05);

		/* Herbe : frottement doux. */
		const grassGain = gain(0);
		loopSrc(white, 1.1).connect(filter('bandpass', 1700, 0.6)).connect(grassGain).connect(this.bus);
		this.grass = new Glide(ctx, grassGain.gain, 0.08);

		/* Vent de la course : bruit rose en bande large, rafales lentes. */
		const windGain = gain(0);
		const windBp = filter('bandpass', 300, 0.55);
		loopSrc(pink, 0.7).connect(windBp).connect(windGain).connect(this.bus);
		const gustDepth = gain(0);
		osc('sine', 0.23).connect(gustDepth).connect(windGain.gain);
		this.wind = new Glide(ctx, windGain.gain, 0.15);
		this.windF = new Glide(ctx, windBp.frequency, 0.2, 3);
		this.gust = new Glide(ctx, gustDepth.gain, 0.3);

		/* Choc sourd : sinus grave qui chute + bruit brun étouffé, enveloppes déclenchées. */
		this.thudGain = gain(0);
		this.thudOsc = osc('sine', 60);
		this.thudOsc.connect(this.thudGain).connect(this.bus);
		this.thudGain.connect(this.verbSend);
		this.thudNoise = gain(0);
		loopSrc(brown, 1.3).connect(filter('lowpass', 320, 0.7)).connect(this.thudNoise).connect(this.bus);

		/* Petit relais des phares. */
		this.tickGain = gain(0);
		loopSrc(white, 0.9).connect(filter('highpass', 2400, 0.8)).connect(this.tickGain).connect(this.bus);

		/* Ambiance : grillons (deux boucles de longueurs premières entre elles) et vent dans les arbres. */
		const ambGain = gain(0.6);
		ambGain.connect(this.bus);
		this.amb = new Glide(ctx, ambGain.gain, 0.5);
		const cricketBus = gain(0.55);
		cricketBus.connect(ambGain);
		const crickets = (seconds: number, seed: number, voices: Parameters<typeof fillCrickets>[3]) => {
			const b = buffer(ctx, seconds, 2);
			const l = new Float32Array(b.length);
			const r = new Float32Array(b.length);
			fillCrickets(l, r, sr, voices, seed);
			b.copyToChannel(l, 0);
			b.copyToChannel(r, 1);
			return b;
		};
		loopSrc(
			crickets(7.7, 5, [
				{ freq: 4350, period: 0.71, pulses: 3, gain: 0.05, pan: -0.65 },
				{ freq: 4820, period: 1.07, pulses: 4, gain: 0.032, pan: 0.5 },
			]),
		).connect(cricketBus);
		loopSrc(
			crickets(5.3, 9, [
				{ freq: 3980, period: 0.83, pulses: 3, gain: 0.022, pan: 0.15 },
				{ freq: 5240, period: 1.31, pulses: 2, gain: 0.018, pan: -0.2 },
			]),
		).connect(cricketBus);
		const treesGain = gain(0.05);
		loopSrc(pink, 2.1).connect(filter('bandpass', 1150, 0.5)).connect(treesGain).connect(ambGain);
		const sway1 = gain(0.025);
		const sway2 = gain(0.016);
		osc('sine', 0.071).connect(sway1).connect(treesGain.gain);
		osc('sine', 0.13).connect(sway2).connect(treesGain.gain);
	}

	attachEngine(v: EngineVoice): void {
		this.voice = v;
		v.output.connect(this.engineGain);
	}

	setVolume(v: number): void {
		const c = Math.min(1, Math.max(0, v));
		this.master.to(c * c);
	}

	setPaused(p: boolean): void {
		this.paused = p;
		const ctx = this.ctx;
		const g = this.pause.gain;
		const t = ctx.currentTime;
		clearTimeout(this.suspendTimer);
		g.cancelScheduledValues(t);
		g.setValueAtTime(g.value, t);
		if (p) {
			g.setTargetAtTime(0, t, 0.08);
			// Une fois le fondu fini, on suspend le contexte : plus de calcul audio en pause.
			this.suspendTimer = window.setTimeout(() => {
				if (this.paused && ctx.state === 'running') ctx.suspend().catch(() => {});
			}, 700);
		} else {
			if (ctx.state === 'suspended') ctx.resume().catch(() => {});
			g.setTargetAtTime(1, t, 0.12);
		}
	}

	update(dt: number, s: Readonly<CarState>, specs: Readonly<CarSpecs>): void {
		const speed = Math.abs(s.speed);

		/* Moteur, avec un creux de charge à chaque rapport montant (boîte auto). */
		const shiftStart = s.gear > this.prevGear && this.prevGear >= 1;
		if (shiftStart) this.shiftT = SHIFT_TIME;
		this.prevGear = s.gear;
		this.shiftT = Math.max(0, this.shiftT - dt);
		const snd = ENGINE_SOUNDS[engineKind(specs)];
		stepTurbo(this.turbo, dt, s.rpm, s.throttle, specs, shiftStart, snd.psshShift);
		const e = engineTargets(s.rpm, s.throttle, specs, this.shiftT / SHIFT_TIME, this.eng, this.turbo);
		this.voice?.set(e);
		this.engineLevel.to(this.voice ? 0.95 * e.gain : 0);

		/* Pneus. */
		const sq = squealLevel(s.slip, speed, s.airborne, s.surface);
		this.squeal.to(2.6 * sq);
		this.squealF1.to(900 + 260 * s.slip + 6 * Math.min(speed, 30));
		this.squealF2.to(1900 + 420 * s.slip);
		this.roll.to(0.32 * rollLevel(speed, s.airborne, s.surface));
		this.rollF.to(140 + 11 * Math.min(speed, 50));
		// Gravier : selon la part de roues dessus et leur glisse, avec fondus d'entrée et de sortie
		// (un frôlement d'accotement ne claque pas).
		const gc = gravelContact(s.wheels, s.surface, s.slip, s.airborne, this.gContact);
		this.gravelCov = stepFade(this.gravelCov, gc.coverage, dt, GRAVEL.fadeIn, GRAVEL.fadeOut);
		this.gravelSlip = stepFade(this.gravelSlip, gc.slip, dt, 0.1, 0.3);
		const g = gravelMix(speed, this.gravelCov, this.gravelSlip, this.gMix);
		this.gravelRoll.to(g.roll);
		this.gravelRollF.to(g.rollF);
		this.spray.to(g.spray);
		this.spray2.to(g.spray2);
		this.sprayRate.to(g.rate);
		this.sprayRate2.to(g.rate * 0.93);
		this.sprayLp.to(g.sprayLp);
		this.gravelMetal.to(g.metal);
		this.grass.to(0.16 * grassLevel(speed, s.airborne, s.surface));

		/* Vent : monte avec la vitesse ; l'ambiance s'efface un peu derrière. */
		const w = windLevel(speed);
		this.wind.to(0.36 * w);
		this.windF.to(240 + 15 * Math.min(speed, 60));
		this.gust.to(0.07 * w);
		this.amb.to(0.6 * (1 - 0.45 * Math.min(1, speed / 30)));

		/* Choc. */
		const t = this.ctx.currentTime;
		const lvl = thudLevel(s.impact);
		if (lvl > 0 && (t - this.lastThud > 0.12 || lvl > this.lastThudLevel * 1.4)) {
			this.lastThud = t;
			this.lastThudLevel = lvl;
			this.thud(lvl, t);
		}

		/* Relais des phares. */
		if (this.highBeam !== null && this.highBeam !== s.highBeam) this.tick(t);
		this.highBeam = s.highBeam;
	}

	private thud(level: number, t: number): void {
		const peak = 0.25 + 0.75 * level;
		const g = this.thudGain.gain;
		g.cancelScheduledValues(t);
		g.setValueAtTime(0.0001, t);
		g.linearRampToValueAtTime(peak, t + 0.006);
		g.setTargetAtTime(0, t + 0.006, 0.06 + 0.09 * level);
		const n = this.thudNoise.gain;
		n.cancelScheduledValues(t);
		n.setValueAtTime(0.0001, t);
		n.linearRampToValueAtTime(1.6 * peak, t + 0.004);
		n.setTargetAtTime(0, t + 0.004, 0.035 + 0.05 * level);
		const f = this.thudOsc.frequency;
		f.cancelScheduledValues(t);
		f.setValueAtTime(72 + 45 * level, t);
		f.exponentialRampToValueAtTime(36, t + 0.3);
	}

	private tick(t: number): void {
		const g = this.tickGain.gain;
		g.cancelScheduledValues(t);
		g.setValueAtTime(0.0001, t);
		g.linearRampToValueAtTime(0.09, t + 0.002);
		g.setTargetAtTime(0, t + 0.002, 0.008);
	}

	dispose(): void {
		clearTimeout(this.suspendTimer);
		this.voice?.dispose();
		for (const s of this.sources) {
			try {
				s.stop();
			} catch {
				/* déjà arrêtée */
			}
		}
	}
}

export const createAudio: CreateAudio = () => {
	let ctx: AudioContext | null = null;
	let mixer: Mixer | null = null;
	let booting: Promise<void> | null = null;
	let volume = 1;
	let paused = false;
	let disposed = false;

	/* Politique autoplay : si le contexte reste suspendu (démarrage à la manette, Échap…),
	   le prochain vrai geste le relance. */
	const unlock = () => {
		if (!ctx || paused || ctx.state !== 'suspended') return;
		ctx.resume().catch(() => {});
	};
	const UNLOCK_EVENTS = ['pointerup', 'keydown', 'touchend', 'click'] as const;
	const armUnlock = (on: boolean) => {
		for (const ev of UNLOCK_EVENTS) {
			if (on) addEventListener(ev, unlock, { capture: true, passive: true });
			else removeEventListener(ev, unlock, { capture: true });
		}
	};

	async function boot(): Promise<void> {
		const AC = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
		if (!AC || disposed) return;
		const c = new AC({ latencyHint: 'interactive' });
		ctx = c;
		// Dans le geste utilisateur, avant tout await.
		if (c.state === 'suspended') c.resume().catch(() => {});
		armUnlock(c.state !== 'running');
		c.addEventListener('statechange', () => armUnlock(!disposed && c.state === 'suspended'));
		const m = new Mixer(c);
		mixer = m;
		m.setVolume(volume);
		if (paused) m.setPaused(true);
		const voice = await createEngineVoice(c);
		if (disposed) {
			voice.dispose();
			return;
		}
		m.attachEngine(voice);
	}

	const audio: Audio = {
		start() {
			booting ??= boot().catch((err) => {
				console.warn('[nightroad] audio indisponible', err);
			});
			return booting;
		},
		update(dt, state, specs) {
			if (!mixer || paused) return;
			mixer.update(dt, state, specs);
		},
		setVolume(v) {
			volume = v;
			mixer?.setVolume(v);
		},
		setPaused(p) {
			if (p === paused) return;
			paused = p;
			mixer?.setPaused(p);
		},
		dispose() {
			disposed = true;
			armUnlock(false);
			mixer?.dispose();
			mixer = null;
			ctx?.close().catch(() => {});
			ctx = null;
		},
	};
	return audio;
};
