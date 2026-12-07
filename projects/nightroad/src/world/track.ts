// Tracé de la route : courbure en clothoïdes intégrée, profil en long, dévers, largeur.
// Calcul pur et déterministe (graine → table), étendu à la demande, jamais libéré : sample(s) donne
// toujours le même résultat, même pour un morceau revisité.
//
// Repère : cap θ, tangente horizontale (cos θ, 0, sin θ), droite (-sin θ, 0, cos θ).
// Courbure κ > 0 = virage à droite (dθ/ds = κ). Dévers b > 0 = côté droit plus bas.
import type { RoadFrame } from '../core/types';
import { clamp01, hash, mulberry32, vnoise1 } from './noise';

/** Pas de la table fine, m. */
export const DS = 2;
/** Une entrée grossière (segments de recherche) toutes les CS entrées fines. */
export const CS = 4;
/** La table commence à s = -PRE : prolongement droit derrière le départ (cul-de-sac, terrain). */
export const PRE = 64;
/** Début du revêtement. La barrière est juste après. */
export const S_START = -4;
/** Maille de la table de hachage spatiale des segments grossiers, m. */
export const CELL = 64;

/** Écart de cap max autour de la direction moyenne, hors épingles (rad). */
const TH_MAX = 1.1;
/** Cap des jambes d'une épingle, de part et d'autre de la direction moyenne (rad). */
const HP_DEV = 1.3;
/** Distance minimale entre deux épingles, m. */
const HP_GAP = 900;

export interface Hairpin {
	/** Début et fin de la zone serrée (rampes comprises à moitié). */
	s0: number;
	s1: number;
	/** +1 = épingle à droite. */
	sign: number;
	radius: number;
}

type Step = { kind: 'corner'; dev: number; r: number; hairpin: boolean } | { kind: 'straight'; len: number };

const LN25 = Math.log(25);
const LN200 = Math.log(200);

export const cellKey = (cx: number, cz: number) => (cx + 32768) * 65536 + (cz + 32768);

export class Track {
	readonly seed: number;
	/** Nombre d'entrées fines calculées. */
	n = 0;
	private cap = 0;
	x = new Float64Array(0);
	z = new Float64Array(0);
	y = new Float64Array(0);
	th = new Float64Array(0);
	g = new Float64Array(0);
	b = new Float64Array(0);
	w = new Float64Array(0);
	gw = new Float64Array(0);
	k = new Float64Array(0);
	hp = new Float64Array(0);
	readonly hairpins: Hairpin[] = [];
	/** Segments grossiers (j = entre les entrées fines CS·j et CS·(j+1)) par case de CELL m. */
	readonly grid = new Map<number, number[]>();

	/* Programme de courbure : nœuds (s, κ), κ linéaire entre deux nœuds. */
	private ks: number[] = [];
	private kk: number[] = [];
	private sLast = 0;
	private kLast = 0;
	private thLast = 0;
	private queue: Step[] = [];
	private lastHairpin = -1e9;
	private rng: () => number;

	/* Programme de pente : nœuds (s, pente), interpolation smoothstep. */
	private gs: number[] = [];
	private gv: number[] = [];
	private grng: () => number;
	private phaseLeft = 0;
	private phase = 0;

	/* Direction moyenne. */
	private phi0: number;
	private l1: number;
	private l2: number;
	private p1: number;
	private p2: number;

	/* Sortie de evalAt (pas d'allocation). */
	ex = 0;
	ey = 0;
	ez = 0;
	eth = 0;
	eg = 0;
	eb = 0;
	ew = 0;
	egw = 0;
	ek = 0;
	ehp = 0;

	constructor(seed: number) {
		this.seed = seed >>> 0;
		const r = mulberry32(hash(this.seed, 1));
		this.phi0 = r() * Math.PI * 2;
		this.l1 = 6000 + 3000 * r();
		this.l2 = 2500 + 1500 * r();
		this.p1 = r() * Math.PI * 2;
		this.p2 = r() * Math.PI * 2;
		this.rng = mulberry32(hash(this.seed, 2));
		this.grng = mulberry32(hash(this.seed, 3));

		this.thLast = this.phi(0);
		this.ks.push(-PRE - 100);
		this.kk.push(0);
		this.sLast = -PRE - 100;
		this.pushKnot(40 + 40 * this.rng(), 0);

		this.gs.push(-1e9, 40);
		this.gv.push(0, 0);
	}

	/** Direction moyenne (rad), qui dérive lentement et reste bornée. */
	phi(s: number): number {
		const t = Math.PI * 2;
		return this.phi0 + 0.55 * Math.sin((t * s) / this.l1 + this.p1) + 0.3 * Math.sin((t * s) / this.l2 + this.p2);
	}

	/* ── Programme de courbure ─────────────────────────────────────────────── */

	private pushKnot(s: number, k: number) {
		if (s <= this.sLast + 1e-6) {
			this.kk[this.kk.length - 1] = k;
			this.kLast = k;
			return;
		}
		this.thLast += ((this.kLast + k) / 2) * (s - this.sLast);
		this.sLast = s;
		this.kLast = k;
		this.ks.push(s);
		this.kk.push(k);
	}

	private rampLen(ka: number, kb: number): number {
		const dk = Math.abs(kb - ka);
		if (dk < 1e-7) return 0;
		const kmax = Math.max(Math.abs(ka), Math.abs(kb), 1 / 400);
		const rmin = 1 / kmax;
		const base = Math.min(45, Math.max(10, 2.2 * Math.sqrt(3 * rmin)));
		return base * Math.min(1.6, Math.max(0.5, dk * rmin));
	}

	private emitStraight(len: number) {
		const lr = this.rampLen(this.kLast, 0);
		const s0 = this.sLast;
		this.pushKnot(s0 + lr, 0);
		this.pushKnot(s0 + Math.max(lr + 1, len), 0);
	}

	private emitCorner(dev: number, r: number, hairpin: boolean) {
		const target = this.phi(this.sLast + 40) + dev;
		const thEff = this.thLast + (this.kLast * this.rampLen(this.kLast, 0)) / 2;
		const delta = target - thEff;
		if (Math.abs(delta) < 0.15) {
			this.emitStraight(25);
			return;
		}
		const sign = delta > 0 ? 1 : -1;
		const kc = sign / r;
		const lr = this.rampLen(this.kLast, kc);
		const lout = this.rampLen(kc, 0);
		const lh = Math.max(0, (target - this.thLast - ((this.kLast + kc) / 2) * lr - (kc * lout) / 2) / kc);
		const s0 = this.sLast;
		this.pushKnot(s0 + lr, kc);
		this.pushKnot(s0 + lr + lh, kc);
		if (hairpin) this.hairpins.push({ s0: s0 + lr * 0.5, s1: s0 + lr + lh + lout * 0.5, sign, radius: r });
	}

	private decide() {
		const rng = this.rng;
		const s = this.sLast;
		const thEff = this.thLast + (this.kLast * this.rampLen(this.kLast, 0)) / 2;
		const dev = thEff - this.phi(s + 40);
		const q = this.queue;

		if (s > 500 && s - this.lastHairpin > HP_GAP && rng() < 0.09) {
			// Épingle : on se met de travers (prép.), courte ligne, demi-tour serré, ligne, retour au cap.
			let h = dev > 0 ? -1 : 1;
			if (rng() < 0.25) h = -h;
			q.push(
				{ kind: 'corner', dev: -h * HP_DEV, r: 40 + 35 * rng(), hairpin: false },
				{ kind: 'straight', len: 15 + 30 * rng() },
				{ kind: 'corner', dev: h * HP_DEV, r: 12 + 3 * rng(), hairpin: true },
				{ kind: 'straight', len: 15 + 30 * rng() },
				{ kind: 'corner', dev: h * (0.45 * rng() - 0.2), r: 35 + 55 * rng(), hairpin: false },
			);
			this.lastHairpin = s;
			return;
		}
		if (this.kLast !== 0 && rng() < 0.3) {
			const u = rng();
			q.push({ kind: 'straight', len: 20 + 100 * u * u });
			return;
		}
		const r = Math.exp(LN25 + (LN200 - LN25) * Math.pow(rng(), 1.4));
		let sign: number;
		if (Math.abs(dev) > 0.65 && rng() < 0.85) sign = dev > 0 ? -1 : 1;
		else if (this.kLast !== 0 && rng() < 0.7) sign = this.kLast > 0 ? -1 : 1;
		else sign = rng() < 0.5 ? -1 : 1;
		const turnMax = r < 60 ? 1.8 : r < 120 ? 1.3 : 0.9;
		const turn = 0.35 + (turnMax - 0.35) * rng();
		let target = Math.max(-TH_MAX, Math.min(TH_MAX, dev + sign * turn));
		if (Math.abs(target - dev) < 0.3) target = Math.max(-TH_MAX, Math.min(TH_MAX, dev - sign * (0.4 + 0.5 * rng())));
		q.push({ kind: 'corner', dev: target, r, hairpin: false });
	}

	private planNext() {
		if (this.queue.length === 0) this.decide();
		const st = this.queue.shift() as Step;
		if (st.kind === 'straight') this.emitStraight(st.len);
		else this.emitCorner(st.dev, st.r, st.hairpin);
	}

	/** Courbure en s (programme de nœuds). */
	kappaAt(s: number): number {
		while (this.sLast < s + 1) this.planNext();
		const ks = this.ks;
		let lo = 0;
		let hi = ks.length - 1;
		if (s <= ks[0]) return this.kk[0];
		while (hi - lo > 1) {
			const mid = (lo + hi) >> 1;
			if (ks[mid] <= s) lo = mid;
			else hi = mid;
		}
		const t = (s - ks[lo]) / (ks[hi] - ks[lo]);
		return this.kk[lo] + (this.kk[hi] - this.kk[lo]) * t;
	}

	/* ── Programme de pente ────────────────────────────────────────────────── */

	private genGrade() {
		const r = this.grng;
		if (this.phaseLeft <= 0) {
			const u = r();
			this.phase = u < 0.42 ? 1 : u < 0.8 ? -1 : 0;
			this.phaseLeft = 600 + 2000 * r();
		}
		const spacing = 120 + 230 * r();
		const v = this.phase === 0 ? (r() * 2 - 1) * 0.03 : this.phase * (0.035 + 0.055 * r());
		this.gs.push(this.gs[this.gs.length - 1] + spacing);
		this.gv.push(v);
		this.phaseLeft -= spacing;
	}

	private gradeRaw(s: number): number {
		const gs = this.gs;
		while (gs[gs.length - 1] < s + 1) this.genGrade();
		let lo = 0;
		let hi = gs.length - 1;
		while (hi - lo > 1) {
			const mid = (lo + hi) >> 1;
			if (gs[mid] <= s) lo = mid;
			else hi = mid;
		}
		let t = (s - gs[lo]) / (gs[hi] - gs[lo]);
		t = t < 0 ? 0 : t > 1 ? 1 : t;
		t = t * t * (3 - 2 * t);
		return this.gv[lo] + (this.gv[hi] - this.gv[lo]) * t;
	}

	/** 0..1 : à quel point on est dans un virage très serré (lissé sur ±30 m). */
	private hairpinFactor(s: number): number {
		let m = 0;
		for (let o = -30; o <= 30; o += 10) m += Math.abs(this.kappaAt(s + o));
		m /= 7;
		return clamp01((m - 0.025) / 0.035);
	}

	/* ── Table fine ────────────────────────────────────────────────────────── */

	private grow() {
		const cap = Math.max(1024, this.cap * 2);
		const g = (a: Float64Array) => {
			const b = new Float64Array(cap);
			b.set(a.subarray(0, this.n));
			return b;
		};
		this.x = g(this.x);
		this.z = g(this.z);
		this.y = g(this.y);
		this.th = g(this.th);
		this.g = g(this.g);
		this.b = g(this.b);
		this.w = g(this.w);
		this.gw = g(this.gw);
		this.k = g(this.k);
		this.hp = g(this.hp);
		this.cap = cap;
	}

	private extend() {
		if (this.n >= this.cap) this.grow();
		const i = this.n;
		const s = -PRE + i * DS;
		const k = s < 0 ? 0 : this.kappaAt(s);
		const hp = s < 0 ? 0 : this.hairpinFactor(s);
		const g = s < 0 ? 0 : this.gradeRaw(s) * (1 - 0.6 * hp);
		if (i === 0) {
			const th0 = this.phi(0);
			this.th[0] = th0;
			this.x[0] = -PRE * Math.cos(th0);
			this.z[0] = -PRE * Math.sin(th0);
			this.y[0] = 0;
		} else {
			const th0 = this.th[i - 1];
			const k0 = this.k[i - 1];
			const km = s - DS / 2 < 0 ? 0 : this.kappaAt(s - DS / 2);
			const thm = th0 + ((k0 + km) / 2) * (DS / 2);
			const th1 = thm + ((km + k) / 2) * (DS / 2);
			this.th[i] = th1;
			this.x[i] = this.x[i - 1] + (DS / 6) * (Math.cos(th0) + 4 * Math.cos(thm) + Math.cos(th1));
			this.z[i] = this.z[i - 1] + (DS / 6) * (Math.sin(th0) + 4 * Math.sin(thm) + Math.sin(th1));
			this.y[i] = this.y[i - 1] + ((this.g[i - 1] + g) / 2) * DS;
		}
		this.k[i] = k;
		this.hp[i] = hp;
		this.g[i] = g;
		this.b[i] = Math.max(-0.05, Math.min(0.05, k * 1.3));
		const sd = this.seed;
		this.w[i] = Math.min(6, 5 + clamp01(0.5 + 0.65 * vnoise1(sd ^ 0x77, s / 650)) + 0.4 * hp);
		this.gw[i] = 0.5 + 0.5 * clamp01(0.5 + 0.7 * vnoise1(sd ^ 0x99, s / 420));
		this.n = i + 1;
		if (i > 0 && i % CS === 0) this.insertSegment(i / CS - 1);
	}

	private insertSegment(j: number) {
		const a = j * CS;
		const b = a + CS;
		const x0 = Math.floor(Math.min(this.x[a], this.x[b]) / CELL);
		const x1 = Math.floor(Math.max(this.x[a], this.x[b]) / CELL);
		const z0 = Math.floor(Math.min(this.z[a], this.z[b]) / CELL);
		const z1 = Math.floor(Math.max(this.z[a], this.z[b]) / CELL);
		for (let cx = x0; cx <= x1; cx++) {
			for (let cz = z0; cz <= z1; cz++) {
				const key = cellKey(cx, cz);
				let list = this.grid.get(key);
				if (!list) this.grid.set(key, (list = []));
				list.push(j);
			}
		}
	}

	/** Garantit que la table couvre s. */
	ensure(s: number) {
		const need = Math.ceil((s + PRE) / DS) + 3;
		while (this.n < need) this.extend();
	}

	/** Nombre de segments grossiers complets. */
	get segments(): number {
		return Math.max(0, Math.floor((this.n - 1) / CS));
	}

	/** Remplit ex, ey, ez, eth, eg, eb, ew, egw, ek, ehp pour s (Hermite sur la table fine). */
	evalAt(s: number) {
		if (s < -PRE) s = -PRE;
		const f = (s + PRE) / DS;
		let i = Math.floor(f);
		if (i + 1 >= this.n) this.ensure(s + DS * 4);
		const t = f - i;
		if (i < 0) i = 0;
		const j = i + 1;
		const t2 = t * t;
		const t3 = t2 * t;
		const h00 = 2 * t3 - 3 * t2 + 1;
		const h10 = t3 - 2 * t2 + t;
		const h01 = -2 * t3 + 3 * t2;
		const h11 = t3 - t2;
		const th0 = this.th[i];
		const th1 = this.th[j];
		this.ex = h00 * this.x[i] + h10 * DS * Math.cos(th0) + h01 * this.x[j] + h11 * DS * Math.cos(th1);
		this.ez = h00 * this.z[i] + h10 * DS * Math.sin(th0) + h01 * this.z[j] + h11 * DS * Math.sin(th1);
		this.ey = h00 * this.y[i] + h10 * DS * this.g[i] + h01 * this.y[j] + h11 * DS * this.g[j];
		this.eth = th0 + (th1 - th0) * t;
		this.eg = this.g[i] + (this.g[j] - this.g[i]) * t;
		this.eb = this.b[i] + (this.b[j] - this.b[i]) * t;
		this.ew = this.w[i] + (this.w[j] - this.w[i]) * t;
		this.egw = this.gw[i] + (this.gw[j] - this.gw[i]) * t;
		this.ek = this.k[i] + (this.k[j] - this.k[i]) * t;
		this.ehp = this.hp[i] + (this.hp[j] - this.hp[i]) * t;
	}

	/** Repère complet en s (s ≥ -PRE). */
	frame(s: number, out: RoadFrame): RoadFrame {
		this.evalAt(s);
		const c = Math.cos(this.eth);
		const sn = Math.sin(this.eth);
		const g = this.eg;
		const b = this.eb;
		out.s = s;
		out.position.set(this.ex, this.ey, this.ez);
		const tl = 1 / Math.sqrt(1 + g * g);
		out.tangent.set(c * tl, g * tl, sn * tl);
		// up = rightRaw × tangent, avec rightRaw = (-sin θ, -b, cos θ)
		const rx = -sn;
		const ry = -b;
		const rz = c;
		const tx = out.tangent.x;
		const ty = out.tangent.y;
		const tz = out.tangent.z;
		out.up.set(ry * tz - rz * ty, rz * tx - rx * tz, rx * ty - ry * tx).normalize();
		out.right.crossVectors(out.tangent, out.up);
		out.width = this.ew;
		return out;
	}

	/** Raffine une abscisse par Newton (projection orthogonale horizontale). Laisse evalAt(s) en place. */
	refine(x: number, z: number, s: number, iters = 3): number {
		for (let it = 0; it < iters; it++) {
			this.evalAt(s);
			const c = Math.cos(this.eth);
			const sn = Math.sin(this.eth);
			const dx = x - this.ex;
			const dz = z - this.ez;
			const lon = dx * c + dz * sn;
			const lat = -dx * sn + dz * c;
			let den = 1 - this.ek * lat;
			if (den < 0.25) den = 0.25;
			let step = lon / den;
			if (step > 12) step = 12;
			else if (step < -12) step = -12;
			s += step;
			if (s < -PRE) s = -PRE;
		}
		this.evalAt(s);
		return s;
	}

	/** Recherche locale sur la table fine à partir d'une abscisse connue. */
	nearestLocal(x: number, z: number, hintS: number): number {
		this.ensure(hintS + 50);
		let i = Math.round((hintS + PRE) / DS);
		if (i < 0) i = 0;
		if (i > this.n - 2) i = this.n - 2;
		const d2 = (k: number) => {
			const dx = x - this.x[k];
			const dz = z - this.z[k];
			return dx * dx + dz * dz;
		};
		let d = d2(i);
		let guard = 0;
		while (guard++ < 2000) {
			if (i + 2 >= this.n) this.ensure(-PRE + (i + 64) * DS);
			const dn = d2(i + 1);
			if (dn < d) {
				i++;
				d = dn;
				continue;
			}
			if (i > 0) {
				const dp = d2(i - 1);
				if (dp < d) {
					i--;
					d = dp;
					continue;
				}
			}
			break;
		}
		return this.refine(x, z, -PRE + i * DS);
	}

	/** Recherche globale via la table de hachage (segments déjà générés). NaN si rien à moins de ~400 m. */
	nearestGlobal(x: number, z: number): number {
		const cx = Math.floor(x / CELL);
		const cz = Math.floor(z / CELL);
		let best = Infinity;
		let bestS = NaN;
		for (let ring = 0; ring <= 6; ring++) {
			for (let ix = cx - ring; ix <= cx + ring; ix++) {
				for (let iz = cz - ring; iz <= cz + ring; iz++) {
					if (Math.max(Math.abs(ix - cx), Math.abs(iz - cz)) !== ring) continue;
					const list = this.grid.get(cellKey(ix, iz));
					if (!list) continue;
					for (const j of list) {
						const a = j * CS;
						const b = a + CS;
						const ax = this.x[a];
						const az = this.z[a];
						const dx = this.x[b] - ax;
						const dz = this.z[b] - az;
						let t = ((x - ax) * dx + (z - az) * dz) / (dx * dx + dz * dz);
						t = t < 0 ? 0 : t > 1 ? 1 : t;
						const px = ax + dx * t - x;
						const pz = az + dz * t - z;
						const d = px * px + pz * pz;
						if (d < best) {
							best = d;
							bestS = -PRE + (a + t * CS) * DS;
						}
					}
				}
			}
			if (best < (ring * CELL) * (ring * CELL)) break;
		}
		if (Number.isNaN(bestS)) return NaN;
		return this.refine(x, z, bestS);
	}
}
