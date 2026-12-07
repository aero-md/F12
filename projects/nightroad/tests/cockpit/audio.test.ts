import { describe, expect, test } from 'bun:test';
import { fillBrown, fillCrackle, fillCrickets, fillPink, loop } from '../../src/audio/buffers';
import { EngineDsp } from '../../src/audio/engine-dsp';
import { engineTargets, newEngineTargets, squealLevel, thudLevel, windLevel } from '../../src/audio/mix';

const SR = 48000;
const SPECS = { idleRpm: 800, redlineRpm: 8200, vtecRpm: 5600, gearCount: 4, topSpeed: 55 };

function render(Dsp: typeof EngineDsp, rpm: number, load: number, vtec: number, limiter = 0, seconds = 0.8) {
	const d = new Dsp(SR);
	d.rpm = rpm;
	d.load = load;
	d.vtec = vtec;
	const n = Math.round(SR * seconds);
	const out = new Float32Array(n);
	const blk = new Float32Array(128);
	for (let i = 0; i < n; i += 128) {
		d.process(blk, 128, rpm, load, vtec, limiter);
		out.set(blk.subarray(0, Math.min(128, n - i)), i);
	}
	return out.subarray(Math.round(SR * 0.2));
}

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

const rms = (x: Float32Array) => Math.sqrt(x.reduce((s, v) => s + v * v, 0) / x.length);
const peak = (x: Float32Array) => x.reduce((p, v) => Math.max(p, Math.abs(v)), 0);

describe('synthèse moteur', () => {
	test('la classe est autonome (sérialisable dans le worklet)', () => {
		const Dsp = new Function(`return (${EngineDsp.toString()});`)() as typeof EngineDsp;
		const x = render(Dsp, 3000, 1, 0, 0, 0.3);
		expect(rms(x)).toBeGreaterThan(0.01);
	});

	test('fréquence d’allumage = rpm / 60 × 2 et ses harmoniques dominent', () => {
		for (const rpm of [1500, 3000, 4500]) {
			const x = render(EngineDsp, rpm, 1, 0);
			const f = (rpm / 60) * 2;
			const fire = mag(x, f);
			// Composantes hors harmoniques d'allumage : nettement plus faibles.
			for (const k of [0.5, 1.25, 1.5, 1.75]) expect(fire).toBeGreaterThan(4 * mag(x, f * k));
		}
	});

	test('reste borné à tous les régimes', () => {
		for (const rpm of [600, 800, 3000, 6000, 8200, 9500])
			for (const load of [0, 0.5, 1])
				for (const vtec of [0, 1]) {
					const x = render(EngineDsp, rpm, load, vtec, 0, 0.4);
					expect(Number.isFinite(rms(x))).toBe(true);
					expect(peak(x)).toBeLessThan(0.98);
				}
	});

	test('la charge fait monter le niveau, sans couper le ralenti', () => {
		const idle = rms(render(EngineDsp, 850, 0.16, 0));
		const full = rms(render(EngineDsp, 4000, 1, 0));
		const off = rms(render(EngineDsp, 4000, 0, 0));
		expect(idle).toBeGreaterThan(0.03);
		expect(full).toBeGreaterThan(off * 2);
	});

	test('VTEC : plus d’aigus au-dessus de la bascule', () => {
		const hf = (x: Float32Array, f: number) => mag(x, f * 4) + mag(x, f * 5) + mag(x, f * 6);
		const f = (6500 / 60) * 2;
		const low = render(EngineDsp, 6500, 1, 0);
		const high = render(EngineDsp, 6500, 1, 1);
		expect(hf(high, f) / rms(high)).toBeGreaterThan(hf(low, f) / rms(low));
	});

	test('rupteur : coupures audibles (enveloppe hachée)', () => {
		const env = (x: Float32Array) => {
			const w = Math.round(SR * 0.02);
			const v: number[] = [];
			for (let i = 0; i + w <= x.length; i += w) v.push(rms(x.subarray(i, i + w)));
			const m = v.reduce((a, b) => a + b, 0) / v.length;
			return Math.sqrt(v.reduce((a, b) => a + (b - m) ** 2, 0) / v.length) / m;
		};
		const on = env(render(EngineDsp, 8200, 1, 1, 1, 1.2));
		const off = env(render(EngineDsp, 8200, 1, 1, 0, 1.2));
		expect(on).toBeGreaterThan(off * 2);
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
		const c = fillCrackle(new Float32Array(SR), SR, 3);
		expect(peak(c)).toBeGreaterThan(0.1);
		const l = new Float32Array(SR * 3);
		const r = new Float32Array(SR * 3);
		fillCrickets(l, r, SR, [{ freq: 4500, period: 0.7, pulses: 3, gain: 0.05, pan: -0.5 }], 1);
		expect(peak(l)).toBeGreaterThan(peak(r));
		expect(peak(l)).toBeLessThan(0.1);
		// Silence en bord de tampon : la boucle ne coupe pas une stridulation.
		expect(Math.abs(l[l.length - 1])).toBeLessThan(1e-6);
	});
});
