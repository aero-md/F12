// Hasard et bruits déterministes, sans allocation. Tout dépend d'une graine entière.

function mix(h: number, k: number): number {
	k = Math.imul(k | 0, 0xcc9e2d51);
	k = (k << 15) | (k >>> 17);
	k = Math.imul(k, 0x1b873593);
	h ^= k;
	h = (h << 13) | (h >>> 19);
	return (Math.imul(h, 5) + 0xe6546b64) | 0;
}

function fmix(h: number): number {
	h ^= h >>> 16;
	h = Math.imul(h, 0x85ebca6b);
	h ^= h >>> 13;
	h = Math.imul(h, 0xc2b2ae35);
	h ^= h >>> 16;
	return h >>> 0;
}

/** Hachage 32 bits non signé de 2 à 4 entiers. */
export function hash(a: number, b: number, c = 0, d = 0): number {
	return fmix(mix(mix(mix(mix(0x2f6b1a3d, a), b), c), d));
}

/** Hachage → [0, 1). */
export const unit = (h: number) => h / 4294967296;

/** Générateur pseudo-aléatoire séquentiel, [0, 1). */
export function mulberry32(seed: number): () => number {
	let a = seed >>> 0;
	return () => {
		a = (a + 0x6d2b79f5) | 0;
		let t = Math.imul(a ^ (a >>> 15), 1 | a);
		t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
		return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
	};
}

const sv = (seed: number, i: number) => unit(hash(seed, i, 0x51ed)) * 2 - 1;

/** Bruit de valeurs 1D, interpolation Catmull-Rom (C1). Environ [-1, 1]. */
export function vnoise1(seed: number, x: number): number {
	const i = Math.floor(x);
	const t = x - i;
	const p0 = sv(seed, i - 1);
	const p1 = sv(seed, i);
	const p2 = sv(seed, i + 1);
	const p3 = sv(seed, i + 2);
	const t2 = t * t;
	const t3 = t2 * t;
	return 0.5 * (2 * p1 + (p2 - p0) * t + (2 * p0 - 5 * p1 + 4 * p2 - p3) * t2 + (3 * p1 - p0 - 3 * p2 + p3) * t3);
}

const GX = [1, -1, 1, -1, 1.4142, -1.4142, 0, 0];
const GY = [1, 1, -1, -1, 0, 0, 1.4142, -1.4142];

function grad(seed: number, i: number, j: number, dx: number, dy: number): number {
	const h = hash(seed, i, j) & 7;
	return GX[h] * dx + GY[h] * dy;
}

const fade = (t: number) => t * t * t * (t * (t * 6 - 15) + 10);

/** Bruit de gradient 2D (Perlin), environ [-1, 1]. */
export function gnoise2(seed: number, x: number, y: number): number {
	const ix = Math.floor(x);
	const iy = Math.floor(y);
	const fx = x - ix;
	const fy = y - iy;
	const u = fade(fx);
	const v = fade(fy);
	const n00 = grad(seed, ix, iy, fx, fy);
	const n10 = grad(seed, ix + 1, iy, fx - 1, fy);
	const n01 = grad(seed, ix, iy + 1, fx, fy - 1);
	const n11 = grad(seed, ix + 1, iy + 1, fx - 1, fy - 1);
	const a = n00 + (n10 - n00) * u;
	const b = n01 + (n11 - n01) * u;
	return (a + (b - a) * v) * 0.9;
}

export const clamp01 = (v: number) => (v < 0 ? 0 : v > 1 ? 1 : v);

export function smoothstep(e0: number, e1: number, x: number): number {
	const t = clamp01((x - e0) / (e1 - e0));
	return t * t * (3 - 2 * t);
}
