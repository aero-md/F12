import { describe, expect, test } from 'bun:test';
import { fillBrown, fillCrickets, fillGravelPings, fillGravelSpray, fillPink, loop } from '../../src/audio/buffers';
import { EngineBank, EngineDsp, type EngineParams } from '../../src/audio/engine-dsp';
import {
	ENGINE_SOUNDS,
	GRAVEL,
	TURBO,
	engineKind,
	engineTargets,
	gravelContact,
	gravelMix,
	newEngineTargets,
	newGravelContact,
	newGravelMix,
	newTurboState,
	squealLevel,
	stepFade,
	stepTurbo,
	thudLevel,
	windLevel,
} from '../../src/audio/mix';
import type { CarSpecs } from '../../src/core/types';

const SR = 48000;
const ENGINE = { cylinders: 4, layout: 'inline' as const, turbo: false };
const SPECS: CarSpecs = { idleRpm: 800, redlineRpm: 8200, vtecRpm: 5600, gearCount: 4, topSpeed: 55, ...ENGINE };
/** Moteurs sans VTEC, rupteurs bas et haut, 6 rapports : aucune valeur n'est présumée. */
const NO_VTEC: CarSpecs = { idleRpm: 850, redlineRpm: 6800, vtecRpm: null, gearCount: 6, topSpeed: 70, ...ENGINE };
const HIGH_REV: CarSpecs = { idleRpm: 900, redlineRpm: 9000, vtecRpm: 6200, gearCount: 5, topSpeed: 62, ...ENGINE };
const I6: CarSpecs = { idleRpm: 800, redlineRpm: 7600, vtecRpm: null, gearCount: 6, topSpeed: 70, cylinders: 6, layout: 'inline', turbo: false };
const FLAT6T: CarSpecs = { idleRpm: 900, redlineRpm: 6800, vtecRpm: null, gearCount: 5, topSpeed: 78, cylinders: 6, layout: 'flat', turbo: true };

/** Architectures telles que l'hôte les pose (dosages d'origine). */
const CIVIC = { cylinders: 4, flat: 0, turbo: 0, idleRpm: 900, redlineRpm: 8700, metal: 0, burble: 0 };
const BMW = { cylinders: 6, flat: 0, turbo: 0, idleRpm: 800, redlineRpm: 7600, metal: 1, burble: 0 };
const PORSCHE = { cylinders: 6, flat: 1, turbo: 1, idleRpm: 900, redlineRpm: 6800, metal: 0, burble: 1 };

function params(over: Partial<EngineParams> = {}): EngineParams {
	return {
		ready: 1,
		rpm: 800,
		load: 0,
		vtec: 0,
		limiter: 0,
		idleRpm: 800,
		redlineRpm: 8200,
		cylinders: 4,
		flat: 0,
		turbo: 0,
		boost: 0,
		dumpSeq: 0,
		dumpAmt: 0,
		level: 1,
		bright: 1,
		bass: 1,
		metal: 0,
		burble: 0,
		whistle: 1,
		pssh: 1,
		...over,
	};
}

/** Rendu par blocs de 128 ; `each` peut modifier les cibles avant chaque bloc. */
function render(p: EngineParams, seconds = 0.8, skip = 0.2, Dsp: typeof EngineDsp = EngineDsp, each?: (t: number, p: EngineParams) => void) {
	const d = new Dsp(SR);
	d.reset(p);
	const n = Math.round(SR * seconds);
	const out = new Float32Array(n);
	const blk = new Float32Array(128);
	for (let i = 0; i < n; i += 128) {
		each?.(i / SR, p);
		d.process(blk, 128, p);
		out.set(blk.subarray(0, Math.min(128, n - i)), i);
	}
	return out.subarray(Math.round(SR * skip));
}
const at = (e: { idleRpm: number; redlineRpm: number }, frac: number) => e.idleRpm + frac * (e.redlineRpm - e.idleRpm);

/** Amplitude de la composante à f (DFT d'un seul point). */
function mag(x: Float32Array, f: number): number {
	let re = 0;
	let im = 0;
	for (let i = 0; i < x.length; i++) {
		const w = (2 * Math.PI * f * i) / SR;
		re += x[i] * Math.cos(w);
		im += x[i] * Math.sin(w);
	}
	return Math.hypot(re, im) / x.length;
}

/** Spectre de puissance moyen (Welch, fenêtre de Hann, N points). */
function psd(x: Float32Array, N = 4096): Float64Array {
	const out = new Float64Array(N / 2);
	const re = new Float64Array(N);
	const im = new Float64Array(N);
	let segs = 0;
	for (let s = 0; s + N <= x.length; s += N / 2) {
		for (let i = 0; i < N; i++) {
			re[i] = x[s + i] * (0.5 - 0.5 * Math.cos((2 * Math.PI * i) / N));
			im[i] = 0;
		}
		for (let i = 1, j = 0; i < N; i++) {
			let bit = N >> 1;
			for (; j & bit; bit >>= 1) j ^= bit;
			j ^= bit;
			if (i < j) {
				[re[i], re[j]] = [re[j], re[i]];
				[im[i], im[j]] = [im[j], im[i]];
			}
		}
		for (let len = 2; len <= N; len <<= 1) {
			const a = (-2 * Math.PI) / len;
			for (let i = 0; i < N; i += len)
				for (let k = 0; k < len / 2; k++) {
					const wr = Math.cos(a * k);
					const wi = Math.sin(a * k);
					const h = i + k + len / 2;
					const xr = re[h] * wr - im[h] * wi;
					const xi = re[h] * wi + im[h] * wr;
					re[h] = re[i + k] - xr;
					im[h] = im[i + k] - xi;
					re[i + k] += xr;
					im[i + k] += xi;
				}
		}
		for (let k = 0; k < N / 2; k++) out[k] += re[k] * re[k] + im[k] * im[k];
		segs++;
	}
	for (let k = 0; k < N / 2; k++) out[k] /= segs || 1;
	return out;
}
function band(P: Float64Array, lo: number, hi: number): number {
	const N = P.length * 2;
	let s = 0;
	for (let k = Math.ceil((lo * N) / SR); k <= Math.floor((hi * N) / SR) && k < P.length; k++) s += P[k];
	return s;
}
/** Part d'une bande dans l'énergie totale, dB. */
const share = (P: Float64Array, lo: number, hi: number) => 10 * Math.log10(band(P, lo, hi) / band(P, 20, 20000));
function peakFreq(P: Float64Array, lo: number, hi: number): number {
	const N = P.length * 2;
	let best = 0;
	let bk = 0;
	for (let k = Math.ceil((lo * N) / SR); k <= Math.floor((hi * N) / SR); k++)
		if (P[k] > best) {
			best = P[k];
			bk = k;
		}
	return (bk * SR) / N;
}
const rms = (x: Float32Array) => Math.sqrt(x.reduce((s, v) => s + v * v, 0) / x.length);
const peak = (x: Float32Array) => x.reduce((p, v) => Math.max(p, Math.abs(v)), 0);
/** Variation de l'enveloppe d'une fenêtre à l'autre (écart-type / moyenne des RMS). */
function envCv(x: Float32Array, seconds: number): number {
	const w = Math.round(SR * seconds);
	const v: number[] = [];
	for (let i = 0; i + w <= x.length; i += w) v.push(rms(x.subarray(i, i + w)));
	const m = v.reduce((a, b) => a + b, 0) / v.length;
	return Math.sqrt(v.reduce((a, b) => a + (b - m) ** 2, 0) / v.length) / m;
}

describe('synthèse moteur : commun', () => {
	test('les classes sont autonomes (sérialisables dans le worklet)', () => {
		const Dsp = new Function(`return (${EngineDsp.toString()});`)() as typeof EngineDsp;
		const Bank = new Function(`return (${EngineBank.toString()});`)() as typeof EngineBank;
		for (const e of [CIVIC, BMW, PORSCHE]) {
			const x = render(params({ ...e, rpm: 3000, load: 1, boost: 0.5 }), 0.3, 0.1, Dsp);
			expect(rms(x)).toBeGreaterThan(0.01);
		}
		const bank = new Bank(SR, Dsp);
		const out = new Float32Array(128);
		for (let i = 0; i < 40; i++) bank.process(out, 128, params({ ...BMW, rpm: 3000, load: 1 }));
		expect(rms(out)).toBeGreaterThan(0.01);
	});

	test('reste borné partout, dosages poussés à fond compris', () => {
		const hot = { level: 2, bright: 1.8, bass: 2.5, metal: 2.5, burble: 2.5, whistle: 2.5, pssh: 2.5 };
		for (const e of [CIVIC, BMW, PORSCHE])
			for (const frac of [-0.1, 0, 0.5, 1, 1.15])
				for (const load of [0, 1])
					for (const tune of [{}, hot]) {
						const x = render(
							params({ ...e, ...tune, rpm: at(e, frac), load, vtec: e === CIVIC ? load : 0, boost: e.turbo * load, limiter: frac >= 1 ? 1 : 0 }),
							0.4,
							0.1,
							EngineDsp,
							(t, p) => {
								if (t > 0.2 && !p.dumpSeq) {
									p.dumpSeq = 1;
									p.dumpAmt = 1;
								}
							},
						);
						expect(Number.isFinite(rms(x))).toBe(true);
						expect(peak(x)).toBeLessThan(0.98);
						expect(rms(x)).toBeGreaterThan(0.005);
					}
	});

	test('niveaux comparables d’un moteur à l’autre (± 4 dB en RMS, pleine charge mi-régime)', () => {
		const lvl = (e: typeof CIVIC) => 20 * Math.log10(rms(render(params({ ...e, rpm: at(e, 0.55), load: 1, boost: e.turbo }), 1.2, 0.3)));
		const civic = lvl(CIVIC);
		expect(Math.abs(lvl(BMW) - civic)).toBeLessThan(4);
		expect(Math.abs(lvl(PORSCHE) - civic)).toBeLessThan(4);
	});

	test('le timbre se répartit sur la plage de la voiture', () => {
		// Même régime absolu : plus brillant sur un moteur à rupteur bas (on est plus haut dans sa plage).
		const bright = (x: Float32Array, f: number) => (mag(x, f * 4) + mag(x, f * 5) + mag(x, f * 6)) / rms(x);
		const f = (5500 / 60) * 2;
		const low = render(params({ rpm: 5500, load: 1, idleRpm: 900, redlineRpm: 9000 }));
		const high = render(params({ rpm: 5500, load: 1, idleRpm: 850, redlineRpm: 6800 }));
		expect(bright(high, f)).toBeGreaterThan(bright(low, f));
	});

	test('dosages : brillance, grave et niveau font ce qu’ils disent', () => {
		for (const e of [CIVIC, BMW, PORSCHE]) {
			const base = psd(render(params({ ...e, rpm: at(e, 0.5), load: 1 }), 1.2, 0.3));
			const bright = psd(render(params({ ...e, rpm: at(e, 0.5), load: 1, bright: 1.6 }), 1.2, 0.3));
			expect(share(bright, 1000, 6000)).toBeGreaterThan(share(base, 1000, 6000) + 1);
			const idle = psd(render(params({ ...e, rpm: e.idleRpm, load: 0.16, bass: 0 }), 1.2, 0.3));
			const deep = psd(render(params({ ...e, rpm: e.idleRpm, load: 0.16, bass: 2 }), 1.2, 0.3));
			expect(band(deep, 20, 150)).toBeGreaterThan(band(idle, 20, 150) * 1.3);
		}
		const a = rms(render(params({ ...BMW, rpm: 4000, load: 1 })));
		const b = rms(render(params({ ...BMW, rpm: 4000, load: 1, level: 0.5 })));
		expect(b / a).toBeCloseTo(0.5, 1);
	});

	test('la charge fait monter le niveau, sans couper le ralenti', () => {
		for (const e of [CIVIC, BMW, PORSCHE]) {
			const idle = rms(render(params({ ...e, rpm: e.idleRpm, load: 0.16 })));
			const full = rms(render(params({ ...e, rpm: 4000, load: 1, boost: e.turbo })));
			const off = rms(render(params({ ...e, rpm: 4000, load: 0 })));
			expect(idle).toBeGreaterThan(0.03);
			expect(full).toBeGreaterThan(off * 2);
		}
	});

	test('rupteur : coupures audibles (enveloppe hachée)', () => {
		for (const e of [CIVIC, BMW, PORSCHE]) {
			const p = { ...e, rpm: e.redlineRpm, load: 1, vtec: e === CIVIC ? 1 : 0, boost: e.turbo };
			const on = envCv(render(params({ ...p, limiter: 1 }), 1.2), 0.02);
			const off = envCv(render(params({ ...p, limiter: 0 }), 1.2), 0.02);
			expect(on).toBeGreaterThan(off * 2);
		}
	});
});

describe('4 en ligne VTEC (Civic)', () => {
	test('fréquence d’allumage = rpm / 60 × 2 et ses harmoniques dominent', () => {
		for (const rpm of [1500, 3000, 4500]) {
			const x = render(params({ rpm, load: 1 }));
			const f = (rpm / 60) * 2;
			const fire = mag(x, f);
			for (const k of [0.5, 1.25, 1.5, 1.75]) expect(fire).toBeGreaterThan(4 * mag(x, f * k));
		}
	});

	test('VTEC : plus d’aigus au-dessus de la bascule', () => {
		const hf = (x: Float32Array, f: number) => mag(x, f * 4) + mag(x, f * 5) + mag(x, f * 6);
		const f = (6500 / 60) * 2;
		const low = render(params({ rpm: 6500, load: 1 }));
		const high = render(params({ rpm: 6500, load: 1, vtec: 1 }));
		expect(hf(high, f) / rms(high)).toBeGreaterThan(hf(low, f) / rms(low));
	});

	test('un 6 cylindres ignore la bascule VTEC', () => {
		const a = render(params({ ...BMW, rpm: 6500, load: 1 }));
		const b = render(params({ ...BMW, rpm: 6500, load: 1, vtec: 1 }));
		expect(rms(b)).toBeCloseTo(rms(a), 6);
	});
});

describe('6 en ligne (BMW)', () => {
	test('fréquence d’allumage = rpm / 60 × 3 et ses harmoniques dominent', () => {
		for (const rpm of [1500, 3000, 4500, 6500]) {
			const x = render(params({ ...BMW, rpm, load: 1 }));
			const f = (rpm / 60) * 3;
			const fire = mag(x, f);
			for (const k of [1 / 3, 2 / 3, 1.25, 1.5, 1.75]) expect(fire).toBeGreaterThan(3 * mag(x, f * k));
		}
	});

	test('plus lisse que le 4 cylindres : enveloppe régulière d’un cycle à l’autre (ralenti, mi-régime)', () => {
		for (const frac of [0, 0.5]) {
			const i6 = render(params({ ...BMW, rpm: at(BMW, frac), load: 0.6 }), 2.2, 0.3);
			const i4 = render(params({ ...CIVIC, rpm: at(CIVIC, frac), load: 0.6 }), 2.2, 0.3);
			expect(envCv(i6, 120 / at(BMW, frac))).toBeLessThan(envCv(i4, 120 / at(CIVIC, frac)));
		}
	});

	test('grave plus profond au ralenti que le 4 cylindres', () => {
		const i6 = psd(render(params({ ...BMW, rpm: BMW.idleRpm, load: 0.16 }), 2.2, 0.3));
		const i4 = psd(render(params({ ...CIVIC, rpm: CIVIC.idleRpm, load: 0.16 }), 2.2, 0.3));
		expect(share(i6, 150, 2000)).toBeLessThan(share(i4, 150, 2000) - 1.5);
	});

	test('montée métallique : les résonances n’apparaissent qu’en haut', () => {
		const metalGain = (frac: number) => {
			const p = { ...BMW, rpm: at(BMW, frac), load: 1 };
			const off = psd(render(params({ ...p, metal: 0 }), 1.5, 0.3));
			const on = psd(render(params({ ...p, metal: 1 }), 1.5, 0.3));
			return share(on, 1500, 4000) - share(off, 1500, 4000);
		};
		expect(Math.abs(metalGain(0.3))).toBeLessThan(0.3);
		expect(metalGain(0.92)).toBeGreaterThan(2);
	});
});

describe('flat-6 turbo (Porsche)', () => {
	/** Ordre 1,5 (bancs alternés) rapporté à la fréquence d'allumage. */
	const bankRatio = (x: Float32Array, rpm: number) => {
		const f = (rpm / 60) * 3;
		return (mag(x, f / 2) + mag(x, (f * 3) / 2)) / mag(x, f);
	};

	test('borborygme : fort ordre 1,5 au ralenti et à bas régime, effacé en haut', () => {
		for (const frac of [0, 0.25]) {
			const rpmF = at(PORSCHE, frac);
			const rpmB = at(BMW, frac);
			const flat = render(params({ ...PORSCHE, rpm: rpmF, load: 0.6 }), 1.5, 0.3);
			const i6 = render(params({ ...BMW, rpm: rpmB, load: 0.6 }), 1.5, 0.3);
			expect(bankRatio(flat, rpmF)).toBeGreaterThan(3 * bankRatio(i6, rpmB));
		}
		const hi = at(PORSCHE, 0.92);
		const low = at(PORSCHE, 0.25);
		const xHi = render(params({ ...PORSCHE, rpm: hi, load: 1, boost: 1 }), 1.5, 0.3);
		const xLow = render(params({ ...PORSCHE, rpm: low, load: 0.6 }), 1.5, 0.3);
		expect(bankRatio(xHi, hi)).toBeLessThan(bankRatio(xLow, low) / 3);
	});

	test('irrégulier d’un cycle à l’autre au ralenti (et réglable)', () => {
		const rpm = PORSCHE.idleRpm;
		const flat = render(params({ ...PORSCHE, rpm, load: 0.16 }), 2.2, 0.3);
		const i6 = render(params({ ...BMW, rpm: BMW.idleRpm, load: 0.16 }), 2.2, 0.3);
		const calm = render(params({ ...PORSCHE, rpm, load: 0.16, burble: 0 }), 2.2, 0.3);
		expect(envCv(flat, 120 / rpm)).toBeGreaterThan(3 * envCv(i6, 120 / BMW.idleRpm));
		expect(envCv(flat, 120 / rpm)).toBeGreaterThan(2 * envCv(calm, 120 / rpm));
	});

	test('sifflement : sa fréquence et son niveau montent avec la pression', () => {
		let lastF = 0;
		let lastShare = -Infinity;
		for (const boost of [0.3, 0.6, 1]) {
			const P = psd(render(params({ ...PORSCHE, rpm: 5000, load: 1, boost }), 1.5, 0.3));
			const f = peakFreq(P, 2500, 9000);
			expect(f).toBeGreaterThan(lastF + 500);
			expect(share(P, 2500, 9000)).toBeGreaterThan(lastShare);
			lastF = f;
			lastShare = share(P, 2500, 9000);
		}
		// Sans turbo, la pression ne fait rien.
		const a = render(params({ ...BMW, rpm: 5000, load: 1, boost: 0 }));
		const b = render(params({ ...BMW, rpm: 5000, load: 1, boost: 1 }));
		expect(rms(b)).toBeCloseTo(rms(a), 6);
	});

	test('décharge : un « pssh » bref dans les aigus quand dumpSeq change', () => {
		const lift = (dump: boolean) =>
			render(params({ ...PORSCHE, rpm: 5000, load: 1, boost: 0.9 }), 1.6, 0, EngineDsp, (t, p) => {
				if (t >= 0.6) {
					p.load = 0;
					p.boost = 0;
					if (dump && !p.dumpSeq) {
						p.dumpSeq = 1;
						p.dumpAmt = 0.9;
					}
				}
			});
		const hf = (x: Float32Array, t0: number, t1: number) => band(psd(x.subarray(Math.round(SR * t0), Math.round(SR * t1)), 2048), 2000, 7000);
		const yes = lift(true);
		const no = lift(false);
		const before = hf(yes, 0.35, 0.6);
		const burst = hf(yes, 0.62, 0.8);
		expect(burst).toBeGreaterThan(before * 3); // plus fort que le sifflement sous pression
		expect(burst).toBeGreaterThan(hf(no, 0.62, 0.8) * 30);
		expect(hf(yes, 1.3, 1.5)).toBeLessThan(burst / 30); // bref : éteint en moins d'une seconde
		// Même compteur : rien de plus.
		const again = render(params({ ...PORSCHE, rpm: 5000, load: 0, boost: 0, dumpSeq: 4, dumpAmt: 1 }), 0.6, 0.1);
		expect(band(psd(again, 2048), 2000, 7000)).toBeLessThan(burst / 30);
	});
});

describe('changement de moteur en pleine partie', () => {
	function run(switchAt: number, seconds: number, steps: [number, Partial<EngineParams>][]) {
		const p = params({ ...CIVIC, rpm: 6000, load: 1, vtec: 1 });
		const bank = new EngineBank(SR, EngineDsp);
		const n = Math.round(SR * seconds);
		const out = new Float32Array(n);
		const blk = new Float32Array(128);
		for (let i = 0; i < n; i += 128) {
			for (const [t, patch] of steps) if (i / SR >= switchAt + t) Object.assign(p, patch);
			bank.process(blk, 128, p);
			out.set(blk.subarray(0, Math.min(128, n - i)), i);
		}
		return out;
	}
	const maxStep = (x: Float32Array, a: number, b: number) => {
		let m = 0;
		for (let i = Math.max(1, Math.round(SR * a)); i < Math.min(x.length, Math.round(SR * b)); i++) m = Math.max(m, Math.abs(x[i] - x[i - 1]));
		return m;
	};

	test('fondu enchaîné : ni clic ni trou, même avec un second changement en plein fondu', () => {
		const x = run(1, 3, [
			[0, { ...PORSCHE, rpm: 4500, vtec: 0, boost: 0.5 }],
			[0.2, { ...BMW, rpm: 5200, boost: 0 }],
		]);
		// Pas de saut d'échantillon plus grand qu'en régime établi.
		expect(maxStep(x, 0.95, 2.1)).toBeLessThan(maxStep(x, 0.3, 0.95) * 1.2);
		// Pas de trou : l'enveloppe (20 ms) ne tombe jamais sous 40 % du plus faible des deux régimes établis.
		const w = Math.round(SR * 0.02);
		const level = (a: number, b: number) => rms(x.subarray(Math.round(SR * a), Math.round(SR * b)));
		const floor = 0.4 * Math.min(level(0.5, 0.95), level(2.3, 3));
		for (let i = Math.round(SR * 0.95); i + w < SR * 2.3; i += w) expect(rms(x.subarray(i, i + w))).toBeGreaterThan(floor);
	});

	test('le fondu dure ~0,45 s puis le nouveau moteur joue seul', () => {
		const bank = new EngineBank(SR, EngineDsp);
		const blk = new Float32Array(128);
		const p = params({ ...CIVIC, rpm: 3000, load: 1 });
		for (let i = 0; i < 40; i++) bank.process(blk, 128, p);
		expect(bank.fading).toBe(false);
		Object.assign(p, BMW);
		bank.process(blk, 128, p);
		expect(bank.fading).toBe(true);
		for (let i = 0; i < Math.ceil((0.45 * SR) / 128); i++) bank.process(blk, 128, p);
		expect(bank.fading).toBe(false);
		expect(bank.cur.kind).toBe(1);
	});

	test('muet tant que l’hôte n’a rien posé (pas de moteur par défaut qui s’invite)', () => {
		const bank = new EngineBank(SR, EngineDsp);
		const blk = new Float32Array(128);
		const p = params({ ...PORSCHE, rpm: 3000, load: 1, ready: 0 });
		bank.process(blk, 128, p);
		expect(peak(blk)).toBe(0);
		p.ready = 1;
		for (let i = 0; i < 20; i++) bank.process(blk, 128, p);
		expect(bank.fading).toBe(false);
		expect(bank.cur.kind).toBe(2);
		expect(rms(blk)).toBeGreaterThan(0.01);
	});
});

describe('mixage', () => {
	test('cibles moteur', () => {
		const out = newEngineTargets();
		engineTargets(800, 0, SPECS, 0, out);
		expect(out.load).toBeGreaterThan(0.1);
		expect(out.vtec).toBe(0);
		engineTargets(7000, 1, SPECS, 0, out);
		expect(out.vtec).toBe(1);
		expect(out.limiter).toBe(0);
		engineTargets(8190, 1, SPECS, 0, out);
		expect(out.limiter).toBe(1);
		engineTargets(6000, 1, SPECS, 1, out);
		expect(out.load).toBeLessThan(0.3);
		expect(engineTargets(5000, 0, SPECS, 0, out).load).toBe(0);
		expect(out.idleRpm).toBe(800);
		expect(out.redlineRpm).toBe(8200);
		expect(out.ready).toBe(1);
	});

	test('sans VTEC : jamais de bascule, rupteur et plage suivent les specs', () => {
		const out = newEngineTargets();
		for (const rpm of [800, 4000, 6000, 6790, 9000]) {
			engineTargets(rpm, 1, NO_VTEC, 0, out);
			expect(out.vtec).toBe(0);
		}
		expect(engineTargets(6700, 1, NO_VTEC, 0, out).limiter).toBe(0);
		expect(engineTargets(6790, 1, NO_VTEC, 0, out).limiter).toBe(1);
		expect(out.idleRpm).toBe(850);
		expect(out.redlineRpm).toBe(6800);
		// Ralenti de cette voiture : la charge minimale reste là.
		expect(engineTargets(850, 0, NO_VTEC, 0, out).load).toBeGreaterThan(0.1);
	});

	test('moteur haut perché : VTEC à son seuil, rupteur à 9 000', () => {
		const out = newEngineTargets();
		expect(engineTargets(6100, 1, HIGH_REV, 0, out).vtec).toBe(0);
		expect(engineTargets(6300, 1, HIGH_REV, 0, out).vtec).toBe(1);
		expect(engineTargets(8200, 1, HIGH_REV, 0, out).limiter).toBe(0);
		expect(engineTargets(8990, 1, HIGH_REV, 0, out).limiter).toBe(1);
	});

	test('caractère choisi par l’architecture et dosages relus à chaque appel', () => {
		expect(engineKind(SPECS)).toBe('i4');
		expect(engineKind(I6)).toBe('i6');
		expect(engineKind(FLAT6T)).toBe('flat6');
		expect(engineKind({ cylinders: 4, layout: 'flat' })).toBe('flat6');
		const out = newEngineTargets();
		engineTargets(3000, 1, FLAT6T, 0, out, { ...newTurboState(), boost: 0.7, seq: 3, amt: 0.6 });
		expect([out.cylinders, out.flat, out.turbo, out.boost, out.dumpSeq, out.dumpAmt]).toEqual([6, 1, 1, 0.7, 3, 0.6]);
		expect(out.burble).toBe(ENGINE_SOUNDS.flat6.burble);
		engineTargets(3000, 1, I6, 0, out, { ...newTurboState(), boost: 0.7 });
		expect([out.cylinders, out.flat, out.turbo, out.boost]).toEqual([6, 0, 0, 0]);
		const sounds = { ...ENGINE_SOUNDS, i6: { ...ENGINE_SOUNDS.i6, metal: 1.7 } };
		expect(engineTargets(3000, 1, I6, 0, out, undefined, sounds).metal).toBe(1.7);
	});

	test('turbo hors pression : le moteur pousse moins fort', () => {
		const out = newEngineTargets();
		const off = engineTargets(4000, 1, FLAT6T, 0, out, newTurboState()).load;
		const on = engineTargets(4000, 1, FLAT6T, 0, out, { ...newTurboState(), boost: 1 }).load;
		expect(on).toBe(1);
		expect(off).toBeLessThan(0.8);
	});

	test('crissement, vent, choc', () => {
		expect(squealLevel(0, 20, false, 'asphalt')).toBe(0);
		expect(squealLevel(1, 20, true, 'asphalt')).toBe(0);
		expect(squealLevel(1, 20, false, 'asphalt')).toBe(1);
		expect(squealLevel(1, 20, false, 'gravel')).toBeLessThan(0.5);
		expect(windLevel(0)).toBe(0);
		expect(windLevel(20)).toBeLessThan(windLevel(40));
		expect(thudLevel(0)).toBe(0);
		expect(thudLevel(30)).toBe(1);
	});
});

describe('pression du turbo', () => {
	const DT = 1 / 60;
	const hold = (t: ReturnType<typeof newTurboState>, seconds: number, rpm: number, thr: number, specs = FLAT6T) => {
		for (let i = 0; i < Math.round(seconds / DT); i++) stepTurbo(t, DT, rpm, thr, specs);
		return t;
	};
	const rpmAt = (frac: number) => at(FLAT6T, frac);

	test('charge × régime, avec un temps de réponse', () => {
		expect(hold(newTurboState(), 3, rpmAt(0.1), 1).boost).toBeLessThan(0.02); // sous le seuil : rien
		expect(hold(newTurboState(), 3, rpmAt(0.8), 0.3).boost).toBeCloseTo(0.3, 1); // demi-charge : demi-pression
		const t = hold(newTurboState(), 0.25, rpmAt(0.8), 1);
		expect(t.boost).toBeGreaterThan(0.1);
		expect(t.boost).toBeLessThan(0.6); // pas instantané
		expect(hold(t, 3, rpmAt(0.8), 1).boost).toBeGreaterThan(0.95);
		// Plus vif en haut qu'en bas de la zone de charge.
		const lo = hold(newTurboState(), 0.4, rpmAt(0.65), 1).boost;
		const hi = hold(newTurboState(), 0.4, rpmAt(1), 1).boost;
		expect(hi).toBeGreaterThan(lo);
	});

	test('lâcher sous pression : décharge (compteur, amplitude) et chute rapide', () => {
		const t = hold(newTurboState(), 3, rpmAt(0.8), 1);
		const seq = t.seq;
		stepTurbo(t, DT, rpmAt(0.8), 0, FLAT6T);
		expect(t.seq).toBe(seq + 1);
		expect(t.amt).toBeGreaterThan(0.9);
		hold(t, 0.2, rpmAt(0.8), 0);
		expect(t.boost).toBeLessThan(0.1);
		expect(t.seq).toBe(seq + 1); // une seule
		// Pédale relevée en douceur (rampe clavier ~0,1 s) : une seule décharge aussi.
		hold(t, 3, rpmAt(0.8), 1);
		const s2 = t.seq;
		for (let thr = 1; thr >= 0; thr -= 0.15) stepTurbo(t, DT, rpmAt(0.8), thr, FLAT6T);
		hold(t, 1, rpmAt(0.8), 0);
		expect(t.seq).toBe(s2 + 1);
	});

	test('pas de « pssh » sans pression, ni sur un moteur atmosphérique', () => {
		const t = hold(newTurboState(), 3, rpmAt(0.1), 1);
		stepTurbo(t, DT, rpmAt(0.1), 0, FLAT6T);
		expect(t.seq).toBe(0);
		const n = hold(newTurboState(), 3, at(I6, 0.8), 1, I6);
		stepTurbo(n, DT, at(I6, 0.8), 0, I6);
		expect(n.seq).toBe(0);
		expect(n.boost).toBe(0);
	});

	test('passage de rapport : décharge dosée par psshShift, rien à 0', () => {
		const t = hold(newTurboState(), 3, rpmAt(0.9), 1);
		stepTurbo(t, DT, rpmAt(0.6), 1, FLAT6T, true, 0);
		expect(t.seq).toBe(0);
		stepTurbo(t, DT, rpmAt(0.6), 1, FLAT6T, true, 0.4);
		expect(t.seq).toBe(1);
		expect(t.amt).toBeCloseTo(0.4 * 0.99, 1);
	});

	test('constantes exposées au réglage', () => {
		expect(TURBO.lagUp).toBeGreaterThan(TURBO.dumpTau);
		expect(TURBO.spoolFull).toBeGreaterThan(TURBO.spoolStart);
	});
});

describe('gravier', () => {
	const wheel = (surface: 'asphalt' | 'gravel' | 'grass', slip = 0, grounded = true) => ({ surface, slip, grounded });

	test('contact : part des roues au sol sur le gravier, glisse moyenne de celles-ci', () => {
		const o = newGravelContact();
		gravelContact([wheel('asphalt'), wheel('gravel', 0.6), wheel('asphalt'), wheel('gravel', 0.2)], 'asphalt', 0, false, o);
		expect(o.coverage).toBe(0.5);
		expect(o.slip).toBeCloseTo(0.4, 9);
		gravelContact([wheel('gravel', 1, false), wheel('gravel'), wheel('gravel'), wheel('gravel')], 'asphalt', 0, false, o);
		expect(o.coverage).toBe(0.75);
		expect(gravelContact([wheel('gravel'), wheel('gravel'), wheel('gravel'), wheel('gravel')], 'gravel', 0, true, o).coverage).toBe(0);
		expect(gravelContact(undefined, 'gravel', 0.3, false, o).coverage).toBe(1);
	});

	test('fondu d’entrée et de sortie : un frôlement d’une frame ne claque pas', () => {
		let c = 0;
		c = stepFade(c, 1, 1 / 60, GRAVEL.fadeIn, GRAVEL.fadeOut);
		expect(c).toBeLessThan(0.15);
		for (let i = 0; i < 30; i++) c = stepFade(c, 1, 1 / 60, GRAVEL.fadeIn, GRAVEL.fadeOut);
		expect(c).toBeGreaterThan(0.85);
		const before = c;
		c = stepFade(c, 0, 1 / 60, GRAVEL.fadeIn, GRAVEL.fadeOut);
		expect(c).toBeGreaterThan(before * 0.9); // la sortie est plus lente que l'entrée
	});

	test('niveaux : rien à l’arrêt ni hors du gravier, montent avec la vitesse et la glisse', () => {
		const m = newGravelMix();
		const total = (g: typeof m) => g.roll + g.spray + g.spray2 + g.metal;
		expect(total(gravelMix(0, 1, 0, m))).toBe(0);
		expect(total(gravelMix(20, 0, 1, m))).toBe(0);
		let prev = 0;
		for (const v of [2, 5, 10, 20, 30]) {
			const t = total(gravelMix(v, 1, 0, m));
			expect(t).toBeGreaterThan(prev);
			prev = t;
		}
		const calm = gravelMix(12, 1, 0, newGravelMix());
		const slide = gravelMix(12, 1, 0.9, newGravelMix());
		expect(slide.spray2).toBeGreaterThan(calm.spray2 * 1.5);
		expect(slide.rate).toBeGreaterThan(calm.rate);
		// La hauteur ne s'envole pas avec la vitesse (l'ancien crépitement montait à ×2,7).
		expect(gravelMix(40, 1, 1, m).rate).toBeLessThan(1.3);
		// Dosages.
		const half = gravelMix(12, 1, 0, newGravelMix(), { ...GRAVEL, level: 0.5 });
		expect(half.spray).toBeCloseTo(calm.spray / 2, 9);
		expect(gravelMix(12, 1, 0, newGravelMix(), { ...GRAVEL, bright: 2 }).sprayLp).toBeCloseTo(calm.sprayLp * 2, 6);
		expect(gravelMix(12, 1, 0, newGravelMix(), { ...GRAVEL, metal: 0 }).metal).toBe(0);
	});

	test('pluie de gravillons : impacts aléatoires (pas de période), large bande et grave', () => {
		const d = fillGravelSpray(new Float32Array(SR * 3), SR, 41);
		// Attaques (enveloppe 1 ms) : intervalles au moins aussi irréguliers qu'un processus de Poisson.
		const w = SR / 1000;
		const env: number[] = [];
		for (let i = 0; i + w <= d.length; i += w) {
			let m = 0;
			for (let j = 0; j < w; j++) m = Math.max(m, Math.abs(d[i + j]));
			env.push(m);
		}
		const on: number[] = [];
		for (let i = 1; i < env.length; i++) if (env[i] > 0.08 && env[i - 1] <= 0.08) on.push(i);
		const iv = on.slice(1).map((v, k) => v - on[k]);
		const mean = iv.reduce((a, b) => a + b, 0) / iv.length;
		const cv = Math.sqrt(iv.reduce((a, b) => a + (b - mean) ** 2, 0) / iv.length) / mean;
		expect(on.length / 3).toBeGreaterThan(20);
		expect(cv).toBeGreaterThan(0.9);
		// Spectre : pas de pic étroit (aucune bande d'un tiers d'octave ne domine ses voisines de 6 dB).
		const P = psd(d);
		for (let f = 300; f < 6000; f *= 1.26) {
			const mid = band(P, f, f * 1.26);
			const side = (band(P, f / 1.26, f) + band(P, f * 1.26, f * 1.59)) / 2;
			expect(10 * Math.log10(mid / side)).toBeLessThan(6);
		}
	});

	test('cailloux métalliques : rares et chacun différent', () => {
		const d = fillGravelPings(new Float32Array(SR * 10), SR, 73);
		let hits = 0;
		let quiet = true;
		for (let i = 0; i < d.length; i++) {
			const loud = Math.abs(d[i]) > 0.15;
			if (loud && quiet) hits++;
			if (loud) quiet = false;
			else if (i % 480 === 0) quiet = true;
		}
		expect(hits).toBeGreaterThan(3);
		expect(hits).toBeLessThan(60);
	});
});

describe('tampons', () => {
	test('les bruits bouclent sans saut à la jointure', () => {
		for (const fill of [fillPink, fillBrown]) {
			const d = fill(new Float32Array(SR), 7);
			let maxStep = 0;
			for (let i = 1; i < d.length; i++) maxStep = Math.max(maxStep, Math.abs(d[i] - d[i - 1]));
			expect(Math.abs(d[0] - d[d.length - 1])).toBeLessThanOrEqual(maxStep * 1.01);
		}
		let k = 0;
		const ramp = loop(new Float32Array(1000), () => k++, 100);
		expect(ramp[0]).toBe(1000);
		expect(ramp[999]).toBe(999);
	});

	test('crépitement et grillons non vides, bornés', () => {
		for (const c of [fillGravelSpray(new Float32Array(SR), SR, 3), fillGravelPings(new Float32Array(SR * 3), SR, 3)]) {
			expect(peak(c)).toBeGreaterThan(0.1);
			expect(Number.isFinite(peak(c))).toBe(true);
		}
		const l = new Float32Array(SR * 3);
		const r = new Float32Array(SR * 3);
		fillCrickets(l, r, SR, [{ freq: 4500, period: 0.7, pulses: 3, gain: 0.05, pan: -0.5 }], 1);
		expect(peak(l)).toBeGreaterThan(peak(r));
		expect(peak(l)).toBeLessThan(0.1);
		// Silence en bord de tampon : la boucle ne coupe pas une stridulation.
		expect(Math.abs(l[l.length - 1])).toBeLessThan(1e-6);
	});
});
