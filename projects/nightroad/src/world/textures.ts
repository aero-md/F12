// Texture de détail procédurale, tuilable, calculée une fois au démarrage (aucun fichier image).
// Une seule RGBA 512² que les shaders de la zone échantillonnent à plusieurs échelles :
//   R = grain   : granulat fin (gravillons et sable), pour l'asphalte, la terre, l'herbe vue de haut
//   G = cailloux : cellules de Voronoï claires séparées de joints sombres (gravier, cailloux)
//   B = fissures : réseau de Voronoï déformé et lacunaire, 1 = fissure (asphalte, roche)
//   A = taches  : fBm de basse fréquence (patines, plaques, teinte)
// Moyennes proches de 0,5 : les shaders s'en servent en modulation autour de 1. Mipmaps et filtrage
// anisotrope sur le GPU : pas de moiré au loin, les traits fins se fondent en gris.
import * as THREE from 'three';
import { hash, unit } from './noise';

export const DETAIL_SIZE = 512;
const N = DETAIL_SIZE;

/** Valeurs de réseau périodiques P × P dans [0, 1). */
function lattice(P: number, seed: number): Float32Array {
	const L = new Float32Array(P * P);
	for (let j = 0; j < P; j++) for (let i = 0; i < P; i++) L[j * P + i] = unit(hash(seed, i, j, P));
	return L;
}

/** Bruit de valeurs périodique (période P mailles), interpolation quintique. x, y en mailles. */
function vnoise(L: Float32Array, P: number, x: number, y: number): number {
	const ix = Math.floor(x);
	const iy = Math.floor(y);
	let u = x - ix;
	let v = y - iy;
	u = u * u * u * (u * (u * 6 - 15) + 10);
	v = v * v * v * (v * (v * 6 - 15) + 10);
	const x0 = ((ix % P) + P) % P;
	const y0 = ((iy % P) + P) % P;
	const x1 = x0 + 1 === P ? 0 : x0 + 1;
	const y1 = y0 + 1 === P ? 0 : y0 + 1;
	const a = L[y0 * P + x0];
	const b = L[y0 * P + x1];
	const c = L[y1 * P + x0];
	const d = L[y1 * P + x1];
	const ab = a + (b - a) * u;
	const cd = c + (d - c) * u;
	return ab + (cd - ab) * v;
}

interface Cells {
	P: number;
	/** Point germe de chaque cellule, dans [0, 1)², et une valeur aléatoire par cellule. */
	px: Float32Array;
	py: Float32Array;
	r: Float32Array;
}

function cells(P: number, seed: number, jitter: number): Cells {
	const px = new Float32Array(P * P);
	const py = new Float32Array(P * P);
	const r = new Float32Array(P * P);
	for (let j = 0; j < P; j++) {
		for (let i = 0; i < P; i++) {
			const h = hash(seed, i, j, 0x5e1);
			const k = j * P + i;
			px[k] = 0.5 + (unit(h) - 0.5) * jitter;
			py[k] = 0.5 + (unit(hash(h, 1)) - 0.5) * jitter;
			r[k] = unit(hash(h, 2));
		}
	}
	return { P, px, py, r };
}

/** Voronoï périodique : remplit V = [F1, F2, valeur de la cellule la plus proche]. x, y en cellules. */
const V = new Float64Array(3);
function voronoi(C: Cells, x: number, y: number) {
	const P = C.P;
	const ix = Math.floor(x);
	const iy = Math.floor(y);
	let f1 = 99;
	let f2 = 99;
	let id = 0;
	for (let dj = -1; dj <= 1; dj++) {
		const cy = iy + dj;
		const wy = cy < 0 ? cy + P : cy >= P ? cy - P : cy;
		for (let di = -1; di <= 1; di++) {
			const cx = ix + di;
			const wx = cx < 0 ? cx + P : cx >= P ? cx - P : cx;
			const k = wy * P + wx;
			const dx = cx + C.px[k] - x;
			const dy = cy + C.py[k] - y;
			const d = dx * dx + dy * dy;
			if (d < f1) {
				f2 = f1;
				f1 = d;
				id = k;
			} else if (d < f2) f2 = d;
		}
	}
	V[0] = Math.sqrt(f1);
	V[1] = Math.sqrt(f2);
	V[2] = C.r[id];
}

const sstep = (a: number, b: number, x: number) => {
	let t = (x - a) / (b - a);
	t = t < 0 ? 0 : t > 1 ? 1 : t;
	return t * t * (3 - 2 * t);
};

/** Étire un canal sur [lo, hi] (centiles approchés) vers [0, 1]. */
function stretch(src: Float32Array, out: Uint8Array, ch: number, gamma = 1) {
	let mn = Infinity;
	let mx = -Infinity;
	for (let i = 0; i < src.length; i++) {
		if (src[i] < mn) mn = src[i];
		if (src[i] > mx) mx = src[i];
	}
	const k = 1 / Math.max(mx - mn, 1e-6);
	for (let i = 0; i < src.length; i++) {
		const v = Math.pow((src[i] - mn) * k, gamma);
		out[i * 4 + ch] = Math.round(v * 255);
	}
}

let cache: Uint8Array | null = null;

/** Pixels RGBA de la texture de détail (calculés une fois, partagés par tous les mondes). */
export function detailPixels(): Uint8Array {
	cache ??= computeDetailPixels();
	return cache;
}

/** Calcul complet (~0,1 s), sans cache. */
export function computeDetailPixels(): Uint8Array {
	const out = new Uint8Array(N * N * 4);
	const R = new Float32Array(N * N);
	const G = new Float32Array(N * N);
	const B = new Float32Array(N * N);
	const Aa = new Float32Array(N * N);

	const S = 0x7e47;
	const chipsA = cells(40, S ^ 1, 0.9);
	const chipsB = cells(96, S ^ 15, 0.9);
	const pebbles = cells(40, S ^ 2, 0.85);
	const pebblesB = cells(72, S ^ 16, 0.9);
	const crack1 = cells(6, S ^ 3, 0.9);
	const crack2 = cells(14, S ^ 4, 0.9);
	const n4 = lattice(4, S ^ 5);
	const n8 = lattice(8, S ^ 6);
	const n16 = lattice(16, S ^ 7);
	const n32 = lattice(32, S ^ 8);
	const n64 = lattice(64, S ^ 9);
	const n128 = lattice(128, S ^ 10);
	const n256 = lattice(256, S ^ 11);
	const w8 = lattice(8, S ^ 12);
	const w8b = lattice(8, S ^ 13);
	const m16 = lattice(16, S ^ 14);

	for (let py = 0; py < N; py++) {
		const v = (py + 0.5) / N;
		for (let px = 0; px < N; px++) {
			const u = (px + 0.5) / N;
			const k = py * N + px;

			// A : taches (fBm 4 → 64).
			const fbm =
				vnoise(n4, 4, u * 4, v * 4) * 0.5 +
				vnoise(n8, 8, u * 8, v * 8) * 0.25 +
				vnoise(n16, 16, u * 16, v * 16) * 0.13 +
				vnoise(n32, 32, u * 32, v * 32) * 0.08 +
				vnoise(n64, 64, u * 64, v * 64) * 0.04;
			Aa[k] = fbm;

			// R : enrobé. Liant sombre sableux, gravillons ronds épars de deux tailles (pas de pavage :
			// une cellule sur deux seulement porte un gravillon, plus petit que la cellule).
			const sand = vnoise(n128, 128, u * 128, v * 128) * 0.6 + vnoise(n256, 256, u * 256, v * 256) * 0.4;
			let asph = 0.22 + 0.22 * sand;
			voronoi(chipsA, u * 40, v * 40);
			if (V[2] < 0.4) {
				const rad = 0.26 + 0.3 * (V[2] / 0.4);
				const s = 1 - sstep(rad - 0.12, rad, V[0]);
				asph += s * (0.35 + 0.5 * ((V[2] * 7.31) % 1) - asph * 0.6);
			}
			voronoi(chipsB, u * 96, v * 96);
			if (V[2] < 0.5) {
				const rad = 0.22 + 0.25 * (V[2] / 0.5);
				const s = 1 - sstep(rad - 0.14, rad, V[0]);
				asph += s * (0.3 + 0.45 * ((V[2] * 5.17) % 1) - asph * 0.5);
			}
			R[k] = asph;

			// G : gravier. Cailloux bombés serrés de deux tailles, ombre dans les creux, sable.
			voronoi(pebbles, u * 40, v * 40);
			const radA = 0.34 + 0.14 * V[2];
			const domeA = Math.max(0, 1 - (V[0] / radA) ** 2);
			const pebA = domeA > 0 ? (0.35 + 0.65 * ((V[2] * 3.7) % 1)) * (0.6 + 0.4 * Math.sqrt(domeA)) : 0;
			voronoi(pebblesB, u * 72, v * 72);
			const radB = 0.3 + 0.15 * V[2];
			const domeB = Math.max(0, 1 - (V[0] / radB) ** 2);
			const pebB = domeB > 0 ? (0.3 + 0.6 * ((V[2] * 6.3) % 1)) * (0.6 + 0.4 * Math.sqrt(domeB)) : 0;
			G[k] = Math.max(pebA, pebB * 0.9, 0.12 + 0.2 * sand);

			// B : fissures. Coordonnées déformées (pas de lignes droites), réseau lacunaire.
			const wx = (vnoise(w8, 8, u * 8, v * 8) - 0.5) * 0.5;
			const wy = (vnoise(w8b, 8, u * 8, v * 8) - 0.5) * 0.5;
			const mask = vnoise(m16, 16, u * 16, v * 16);
			voronoi(crack1, u * 6 + wx * 1.2, v * 6 + wy * 1.2);
			// Demi-largeur ~1 px (6 cellules sur 512 px), un peu variable.
			const e1 = V[1] - V[0];
			const c1 = 1 - sstep(0.006, 0.02 + 0.012 * mask, e1);
			voronoi(crack2, u * 14 + wx * 2.5, v * 14 + wy * 2.5);
			const e2 = V[1] - V[0];
			const c2 = 1 - sstep(0.01, 0.035, e2);
			B[k] = Math.max(c1 * sstep(0.3, 0.5, mask + 0.15), 0.55 * c2 * sstep(0.55, 0.7, mask));
		}
	}
	stretch(R, out, 0);
	stretch(G, out, 1);
	for (let i = 0; i < B.length; i++) out[i * 4 + 2] = Math.round(Math.min(1, Math.max(0, B[i])) * 255);
	stretch(Aa, out, 3);
	return out;
}

/** Texture GPU (à libérer avec dispose()). Répétée, mipmaps, anisotropie selon la qualité. */
export function createDetailTexture(anisotropy: number): THREE.DataTexture {
	const tex = new THREE.DataTexture(detailPixels(), N, N, THREE.RGBAFormat, THREE.UnsignedByteType);
	tex.name = 'world.detail';
	tex.wrapS = THREE.RepeatWrapping;
	tex.wrapT = THREE.RepeatWrapping;
	tex.magFilter = THREE.LinearFilter;
	tex.minFilter = THREE.LinearMipmapLinearFilter;
	tex.generateMipmaps = true;
	tex.anisotropy = anisotropy;
	tex.colorSpace = THREE.NoColorSpace;
	tex.needsUpdate = true;
	return tex;
}
