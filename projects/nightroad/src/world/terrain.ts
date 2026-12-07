// Fonction de hauteur du terrain H(x, z). La même sert au maillage (sommets de la grille) et à
// groundAt (qui interpole ces sommets comme le GPU) : ce qu'on touche est ce qu'on voit.
//
// 1. Versant naturel, relatif à la route : pour chaque tronçon proche (minimum local de distance
//    le long du tracé, donc les deux jambes d'une épingle comptent), hauteur de la route + profil du
//    versant ; mélange pondéré par la distance. Plus un bruit 2D mondial, nul près de la route.
// 2. Terrassement : chaque tronçon à moins de RC m borne le terrain dans un cône (déblai ≤ KC,
//    remblai ≤ KF) qui part du bord de l'accotement, avec un fossé plat ; sous la chaussée le terrain
//    est enfoncé de SINK. Le tronçon le plus proche est appliqué en dernier : il a le dernier mot.
import { gnoise2, smoothstep } from './noise';
import { DITCH, FLAT, KC, KF, RAIL_STEP, SHELF_DROP, SINK, type Profile } from './profile';
import { CELL, CS, DS, PRE, S_START, cellKey, type Track } from './track';

/** Rayon d'influence du versant, m. */
export const RS = 160;
/** Rayon du terrassement, m. */
const RC = 70;
const MAXC = 24;

export class Terrain {
	private D = new Float64Array(256);
	private Tt = new Float64Array(256);
	private cq = new Int32Array(MAXC);
	private cd = new Float64Array(MAXC);
	private cs = new Float64Array(MAXC);
	private cside = new Float64Array(MAXC);
	private ord = new Int32Array(MAXC);
	private nc = 0;
	private readonly s1: number;
	private readonly s2: number;
	private readonly s3: number;

	/** Après height() : tronçon le plus proche (valeurs grossières). */
	nearS = 0;
	nearD = 0;
	nearSide = 1;
	nearE = 0;

	constructor(
		private track: Track,
		private profile: Profile,
		seed: number,
	) {
		this.s1 = (seed ^ 0x1001) >>> 0;
		this.s2 = (seed ^ 0x2002) >>> 0;
		this.s3 = (seed ^ 0x3003) >>> 0;
	}

	/** Segments grossiers (triés, uniques) à moins de `radius` m du point. */
	gather(cx: number, cz: number, radius: number): Int32Array {
		const tr = this.track;
		const c0x = Math.floor((cx - radius) / CELL);
		const c1x = Math.floor((cx + radius) / CELL);
		const c0z = Math.floor((cz - radius) / CELL);
		const c1z = Math.floor((cz + radius) / CELL);
		const seen = new Set<number>();
		const r2 = (radius + CS * DS) * (radius + CS * DS);
		for (let ix = c0x; ix <= c1x; ix++) {
			for (let iz = c0z; iz <= c1z; iz++) {
				const list = tr.grid.get(cellKey(ix, iz));
				if (!list) continue;
				for (const j of list) {
					if (seen.has(j)) continue;
					const a = j * CS;
					const mx = (tr.x[a] + tr.x[a + CS]) / 2 - cx;
					const mz = (tr.z[a] + tr.z[a + CS]) / 2 - cz;
					if (mx * mx + mz * mz <= r2) seen.add(j);
				}
			}
		}
		const out = Int32Array.from(seen);
		out.sort();
		return out;
	}

	private ensureCap(n: number) {
		if (this.D.length >= n) return;
		let c = this.D.length;
		while (c < n) c *= 2;
		this.D = new Float64Array(c);
		this.Tt = new Float64Array(c);
	}

	/** Distances aux segments, puis tronçons candidats (minima locaux). Rend l'indice du plus proche. */
	private candidates(x: number, z: number, list: Int32Array): number {
		const tr = this.track;
		const n = list.length;
		this.ensureCap(n);
		const D = this.D;
		const Tt = this.Tt;
		let best = Infinity;
		for (let q = 0; q < n; q++) {
			const a = list[q] * CS;
			const ax = tr.x[a];
			const az = tr.z[a];
			const dx = tr.x[a + CS] - ax;
			const dz = tr.z[a + CS] - az;
			let t = ((x - ax) * dx + (z - az) * dz) / (dx * dx + dz * dz);
			t = t < 0 ? 0 : t > 1 ? 1 : t;
			const px = ax + dx * t - x;
			const pz = az + dz * t - z;
			const d = Math.sqrt(px * px + pz * pz);
			D[q] = d;
			Tt[q] = t;
			if (d < best) best = d;
		}
		let nc = 0;
		let near = -1;
		for (let q = 0; q < n && nc < MAXC; q++) {
			const d = D[q];
			if (d >= RS && d > best) continue;
			const j = list[q];
			const prev = q > 0 && list[q - 1] === j - 1 ? D[q - 1] : Infinity;
			const next = q + 1 < n && list[q + 1] === j + 1 ? D[q + 1] : Infinity;
			if (!(d <= prev && d < next)) continue;
			const a = j * CS;
			const ax = tr.x[a];
			const az = tr.z[a];
			const dx = tr.x[a + CS] - ax;
			const dz = tr.z[a + CS] - az;
			const lat = -(x - ax) * dz + (z - az) * dx;
			this.cq[nc] = q;
			this.cd[nc] = d;
			this.cs[nc] = -PRE + (a + Tt[q] * CS) * DS;
			this.cside[nc] = lat >= 0 ? 1 : -1;
			if (near < 0 || d < this.cd[near]) near = nc;
			nc++;
		}
		this.nc = nc;
		return near;
	}

	/** Hauteur du terrain en (x, z), avec les segments `list` (issus de gather). */
	height(x: number, z: number, list: Int32Array): number {
		const tr = this.track;
		const pf = this.profile;
		const near = this.candidates(x, z, list);
		const nc = this.nc;
		if (near < 0) return 0;

		// 1. Versant naturel.
		let sw = 0;
		let swb = 0;
		let nearBase = 0;
		for (let c = 0; c < nc; c++) {
			const q = this.cq[c];
			const d = this.cd[c];
			const a = list[q] * CS;
			const t = this.Tt[q];
			const yc = tr.y[a] + (tr.y[a + CS] - tr.y[a]) * t;
			const edge = tr.w[a] / 2 + tr.gw[a];
			const e = d > edge ? d - edge : 0;
			const s = this.cs[c];
			const side = this.cside[c];
			const b = yc + pf.base(s, side, e, pf.slope(s, side));
			if (c === near) {
				nearBase = b;
				this.nearE = e;
			}
			if (d < RS) {
				const u = 1 - (d / RS) * (d / RS);
				const w = (u * u) / ((d + 8) * (d + 8));
				sw += w;
				swb += w * b;
			}
		}
		let h = sw > 1e-12 ? swb / sw : nearBase;
		const e = this.nearE;
		h +=
			18 * gnoise2(this.s1, x / 260, z / 260) * smoothstep(4, 70, e) +
			5 * gnoise2(this.s2, x / 70, z / 70) * smoothstep(3, 30, e) +
			1.2 * gnoise2(this.s3, x / 17, z / 17) * smoothstep(1.5, 10, e);

		this.nearS = this.cs[near];
		this.nearD = this.cd[near];
		this.nearSide = this.cside[near];

		// 2. Terrassement, du plus loin au plus proche.
		let m = 0;
		for (let c = 0; c < nc; c++) if (this.cd[c] < RC) this.ord[m++] = c;
		for (let i = 1; i < m; i++) {
			const v = this.ord[i];
			let k = i - 1;
			while (k >= 0 && this.cd[this.ord[k]] < this.cd[v]) {
				this.ord[k + 1] = this.ord[k];
				k--;
			}
			this.ord[k + 1] = v;
		}
		for (let i = 0; i < m; i++) {
			const c = this.ord[i];
			const s = tr.refine(x, z, this.cs[c], 2);
			const cth = Math.cos(tr.eth);
			const sth = Math.sin(tr.eth);
			const dx = x - tr.ex;
			const dz = z - tr.ez;
			const lat = -dx * sth + dz * cth;
			const edge = tr.ew / 2 + tr.egw;
			const latc = lat < -edge ? -edge : lat > edge ? edge : lat;
			const yref = tr.ey - latc * tr.eb;
			let ee = Math.abs(lat) - edge;
			if (s < S_START) {
				const l = S_START - s;
				const o = ee > 0 ? ee : 0;
				ee = Math.sqrt(o * o + l * l);
			}
			if (ee <= 0) {
				h = yref - SINK;
			} else {
				// Déblai : fossé doux puis talus. Remblai : bas-côté roulable jusqu'au-delà de l'obstacle
				// dur (glissière, paroi, lisière), puis seulement le talus.
				const hi = yref + KC * (ee > FLAT ? ee - FLAT : 0) - (ee < FLAT ? DITCH * Math.sin((Math.PI * ee) / FLAT) : 0);
				const v = s < S_START ? 0.8 : pf.shelf(s, lat < 0 ? -1 : 1);
				const lo = yref - (ee < v ? SHELF_DROP * smoothstep(0, 0.8, ee) : SHELF_DROP + KF * (ee - v));
				h = h < lo ? lo : h > hi ? hi : h;
			}
		}
		return h;
	}

	/**
	 * Marge (m) entre le point et la lisière de chaque tronçon proche : < 0 = trop près d'une route
	 * pour un arbre. Valeurs grossières, déterministes.
	 */
	clearance(x: number, z: number, list: Int32Array): number {
		const tr = this.track;
		this.candidates(x, z, list);
		let worst = Infinity;
		for (let c = 0; c < this.nc; c++) {
			const d = this.cd[c];
			if (d > 40) continue;
			const a = list[this.cq[c]] * CS;
			const edge = tr.w[a] / 2 + tr.gw[a];
			const s = this.cs[c];
			const side = this.cside[c];
			const m = s < 1 ? d - edge - 6 : d - edge - this.profile.treeOff(Math.round(s / RAIL_STEP), side);
			if (m < worst) worst = m;
		}
		return worst;
	}
}
