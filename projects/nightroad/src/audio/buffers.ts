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

/**
 * Crépitement de gravier : impulsions éparses, brèves, d'amplitude et de signe aléatoires.
 * `density` = impulsions par seconde à vitesse de lecture 1.
 */
export function fillCrackle(d: Float32Array, sampleRate: number, seed: number, density = 140): Float32Array {
	const r = rng(seed);
	d.fill(0);
	const n = Math.round((d.length / sampleRate) * density);
	for (let k = 0; k < n; k++) {
		const at = Math.floor(r() * d.length);
		const amp = (0.25 + 0.75 * r() * r()) * (r() < 0.5 ? -1 : 1);
		const len = Math.round(sampleRate * (0.0004 + 0.0018 * r()));
		const tau = len / 3;
		const ring = 0.3 + 0.6 * r();
		for (let j = 0; j < len; j++) {
			const i = (at + j) % d.length;
			// Petit clic amorti, légèrement oscillant (caillou qui tinte).
			d[i] += amp * Math.exp(-j / tau) * Math.cos(j * ring);
		}
	}
	return d;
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
