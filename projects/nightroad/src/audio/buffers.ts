// Tampons procéduraux (bruits, crépitement de gravier, grillons), calculés une fois au démarrage.
// Fonctions pures sur des Float32Array : testables sans WebAudio.

/** Générateur pseudo-aléatoire déterministe (mulberry32), 0..1. */
export function rng(seed: number): () => number {
	let a = seed >>> 0;
	return () => {
		a = (a + 0x6d2b79f5) >>> 0;
		let t = a;
		t = Math.imul(t ^ (t >>> 15), t | 1);
		t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
		return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
	};
}

export function fillWhite(d: Float32Array, seed: number): Float32Array {
	const r = rng(seed);
	for (let i = 0; i < d.length; i++) d[i] = r() * 2 - 1;
	return d;
}

/** Bruit rose (filtre de Paul Kellet), bouclable, normalisé en RMS. */
export function fillPink(d: Float32Array, seed: number, rms = 0.25): Float32Array {
	const r = rng(seed);
	let b0 = 0,
		b1 = 0,
		b2 = 0,
		b3 = 0,
		b4 = 0,
		b5 = 0,
		b6 = 0;
	// Mise en régime des filtres avant d'écrire.
	const next = () => {
		const w = r() * 2 - 1;
		b0 = 0.99886 * b0 + w * 0.0555179;
		b1 = 0.99332 * b1 + w * 0.0750759;
		b2 = 0.969 * b2 + w * 0.153852;
		b3 = 0.8665 * b3 + w * 0.3104856;
		b4 = 0.55 * b4 + w * 0.5329522;
		b5 = -0.7616 * b5 - w * 0.016898;
		const y = b0 + b1 + b2 + b3 + b4 + b5 + b6 + w * 0.5362;
		b6 = w * 0.115926;
		return y;
	};
	for (let i = 0; i < 4096; i++) next();
	return normalize(loop(d, next), rms);
}

/** Bruit brun (marche aléatoire amortie), bouclable, normalisé en RMS. */
export function fillBrown(d: Float32Array, seed: number, rms = 0.25): Float32Array {
	const r = rng(seed);
	let y = 0;
	const next = () => (y = (y + 0.02 * (r() * 2 - 1)) * 0.998);
	for (let i = 0; i < 4096; i++) next();
	return normalize(loop(d, next), rms);
}

/**
 * Remplit `d` avec `next()` de façon bouclable : on génère un peu plus loin que la fin, et cette
 * suite se fond dans le début (fondu à puissance constante). La fin enchaîne alors sans clic sur
 * le début, qui prolonge exactement le dernier échantillon.
 */
export function loop(d: Float32Array, next: () => number, fade = Math.min(4096, d.length >> 2)): Float32Array {
	const n = d.length;
	for (let i = 0; i < n; i++) d[i] = next();
	for (let j = 0; j < fade; j++) {
		const t = j / fade;
		d[j] = d[j] * Math.sqrt(t) + next() * Math.sqrt(1 - t);
	}
	return d;
}

/** Intervalle exponentiel (processus de Poisson) de taux `rate` par seconde. */
const expo = (r: () => number, rate: number) => -Math.log(1 - r() * 0.999999) / rate;

/**
 * Pluie de gravillons projetés par les roues contre les passages de roue et le bas de caisse :
 * des RAFALES (instants de Poisson, ~7/s) de 3 à 14 impacts serrés (Poisson aussi, sur 25-110 ms),
 * plus des impacts isolés. Chaque impact est un éclat de bruit LARGE BANDE très bref (0,3-1,4 ms)
 * avec un petit coup sourd de tôle/plastique ; amplitudes très inégales. Jamais de période ni de
 * bande étroite. `density` multiplie le nombre de rafales. Bouclable (indices repliés).
 */
export function fillGravelSpray(d: Float32Array, sampleRate: number, seed: number, density = 1): Float32Array {
	const r = rng(seed);
	d.fill(0);
	const n = d.length;
	const hit = (at: number, amp: number) => {
		const tauN = sampleRate * (0.0003 + 0.0011 * r());
		const tauB = sampleRate * (0.0015 + 0.0025 * r());
		const w = (2 * Math.PI * (220 + 600 * r())) / sampleRate;
		const sign = r() < 0.5 ? -1 : 1;
		const len = Math.ceil(Math.max(tauN, tauB) * 5);
		for (let j = 0; j < len; j++) {
			const i = (at + j) % n;
			d[i] += amp * ((r() * 2 - 1) * Math.exp(-j / tauN) + sign * 0.45 * Math.sin(j * w) * Math.exp(-j / tauB));
		}
	};
	const end = n / sampleRate;
	// Rafales.
	for (let t = expo(r, 7 * density); t < end; t += expo(r, 7 * density)) {
		const count = 3 + Math.floor(r() * 12);
		const span = 0.025 + 0.085 * r();
		const big = 0.3 + 0.7 * r();
		for (let k = 0, u = 0; k < count; k++) {
			u += expo(r, count / span);
			const a = big * (0.2 + 0.8 * r() ** 2) * (1 - 0.5 * Math.min(1, u / span));
			hit(Math.floor((t + u) * sampleRate), a);
		}
	}
	// Impacts isolés.
	for (let t = expo(r, 14 * density); t < end; t += expo(r, 14 * density)) hit(Math.floor(t * sampleRate), 0.1 + 0.5 * r() ** 3);
	return normalize(d, 0.12);
}

/**
 * Cailloux contre la carrosserie : rares (Poisson, ~1,3/s), plus sonores, timbre métallique fait de
 * trois partiels INHARMONIQUES tirés au hasard (1,3-4,8 kHz) qui s'éteignent en 8-30 ms : chaque
 * coup sonne différemment, rien de périodique. Bouclable.
 */
export function fillGravelPings(d: Float32Array, sampleRate: number, seed: number, rate = 1.3): Float32Array {
	const r = rng(seed);
	d.fill(0);
	const n = d.length;
	for (let t = expo(r, rate); t * sampleRate < n; t += expo(r, rate)) {
		const at = Math.floor(t * sampleRate);
		const amp = 0.4 + 0.6 * r();
		const tau = sampleRate * (0.008 + 0.022 * r());
		const f0 = 1300 + 1800 * r();
		const w1 = (2 * Math.PI * f0) / sampleRate;
		const w2 = w1 * (1.38 + 0.3 * r());
		const w3 = w1 * (2.05 + 0.5 * r());
		const len = Math.ceil(tau * 5);
		for (let j = 0; j < len; j++) {
			const i = (at + j) % n;
			const e = Math.exp(-j / tau);
			const click = j < 24 ? (r() * 2 - 1) * (1 - j / 24) * 0.8 : 0;
			d[i] += amp * (click + e * (Math.sin(j * w1) + 0.6 * Math.sin(j * w2) * e + 0.35 * Math.sin(j * w3) * e));
		}
	}
	return normalize(d, 0.1);
}

export function normalize(d: Float32Array, rms: number): Float32Array {
	let s = 0;
	let mean = 0;
	for (let i = 0; i < d.length; i++) mean += d[i];
	mean /= d.length || 1;
	for (let i = 0; i < d.length; i++) {
		d[i] -= mean;
		s += d[i] * d[i];
	}
	const cur = Math.sqrt(s / (d.length || 1));
	if (cur > 0) {
		const g = rms / cur;
		for (let i = 0; i < d.length; i++) d[i] *= g;
	}
	return d;
}

export interface CricketVoice {
	/** Fréquence porteuse, Hz. */
	freq: number;
	/** Période des stridulations, s. */
	period: number;
	/** Impulsions par stridulation. */
	pulses: number;
	/** Gain (avant panoramique). */
	gain: number;
	/** -1 (gauche) .. 1 (droite). */
	pan: number;
}

/**
 * Grillons : chaque stridulation = quelques impulsions sinusoïdales de ~14 ms. Écrit en stéréo.
 * Les stridulations qui chevaucheraient la fin du tampon sont omises (boucle propre).
 */
export function fillCrickets(
	left: Float32Array,
	right: Float32Array,
	sampleRate: number,
	voices: readonly CricketVoice[],
	seed: number,
): void {
	const r = rng(seed);
	left.fill(0);
	right.fill(0);
	const n = left.length;
	const pulseLen = Math.round(0.014 * sampleRate);
	const pulseGap = Math.round(0.021 * sampleRate);
	for (const v of voices) {
		const gl = v.gain * Math.sqrt((1 - v.pan) / 2);
		const gr = v.gain * Math.sqrt((1 + v.pan) / 2);
		const chirpLen = v.pulses * pulseGap;
		let t = r() * v.period;
		while (true) {
			const start = Math.round(t * sampleRate);
			if (start + chirpLen >= n) break;
			const amp = 0.7 + 0.3 * r();
			const detune = 1 + (r() - 0.5) * 0.01;
			// Une stridulation sur huit est sautée : les grillons font des pauses.
			if (r() > 0.125) {
				for (let p = 0; p < v.pulses; p++) {
					const s0 = start + p * pulseGap;
					const pa = amp * (p === 0 ? 0.7 : 1);
					for (let j = 0; j < pulseLen; j++) {
						const env = Math.sin((Math.PI * j) / pulseLen);
						const ph = (2 * Math.PI * v.freq * detune * j) / sampleRate;
						const s = pa * env * env * Math.sin(ph);
						left[s0 + j] += s * gl;
						right[s0 + j] += s * gr;
					}
				}
			}
			t += v.period * (0.88 + 0.24 * r());
		}
	}
}
