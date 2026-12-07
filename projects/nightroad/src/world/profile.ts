// Paramètres de bord de route, fonctions pures de (s, côté) : pente du versant, paroi, ravin,
// lisière, glissières, obstacles durs. Partagés par le terrain, le décor et project().
import { clamp01, smoothstep, vnoise1 } from './noise';
import { DS, PRE, S_START, type Track } from './track';

/** Bande plate (fossé) entre l'accotement et le talus de déblai, m. ≥ diagonale d'une maille de terrain. */
export const FLAT = 3;
/** Pente max d'un déblai (paroi) et d'un remblai. */
export const KC = 2.2;
export const KF = 1.5;
/** Le terrain passe sous la chaussée de SINK m. */
export const SINK = 0.1;
export const DITCH = 0.2;
/** Échelle de saturation du versant, m. */
const SX = 70;
/** Décalage de la glissière depuis le bord de l'accotement, m. */
export const RAIL_OFF = 0.45;
/** Pas de décision des glissières, m. */
export const RAIL_STEP = 4;

export class Profile {
	private readonly sd: number;
	private rails = new Uint8Array(0);

	constructor(
		seed: number,
		private track: Track,
	) {
		this.sd = seed >>> 0;
	}

	/** Pente moyenne du versant : > 0 il monte (paroi), < 0 il plonge (ravin). */
	slope(s: number, side: number): number {
		const c = 1.1 * vnoise1(this.sd ^ 0xa1, s / 520);
		const v = 0.1 + 0.35 * vnoise1(this.sd ^ 0xa2, s / 800);
		const r = side * c + v;
		return r < -1.15 ? -1.15 : r > 1.3 ? 1.3 : r;
	}

	/** 0..1 : marche rocheuse juste après le fossé (côté amont). */
	cliff(s: number, side: number, slope: number): number {
		if (slope <= 0.45) return 0;
		return smoothstep(0.45, 0.9, slope) * clamp01(0.5 + 0.9 * vnoise1(this.sd ^ (side > 0 ? 0xa3 : 0xa4), s / 90));
	}

	/** Hauteur du versant naturel au-dessus de la route, à e m du bord de l'accotement. */
	base(s: number, side: number, e: number, slope: number): number {
		let h = slope * SX * (1 - Math.exp(-e / SX));
		if (slope > 0.45) h += 10 * this.cliff(s, side, slope) * smoothstep(FLAT, FLAT + 3, e);
		else if (slope < -0.35) h -= 8 * smoothstep(-0.35, -0.8, slope) * smoothstep(0.5, 7, e);
		// Derrière la barrière, le versant se relève : pas de couloir dans l'axe.
		if (s < S_START) h += (S_START - s) * 0.9;
		return h;
	}

	/** Distance de la lisière au bord de l'accotement, m. */
	treeline(s: number, side: number): number {
		return 1.6 + 9 * clamp01(0.5 + 0.8 * vnoise1(this.sd ^ (side > 0 ? 0xa5 : 0xa6), s / 150));
	}

	private railRaw(n: number, side: number): boolean {
		const s = n * RAIL_STEP;
		if (s < 12) return false;
		if (this.slope(s, side) < -0.45) return true;
		const k = this.track.kappaAt(s);
		return k * side < 0 && Math.abs(k) > 1 / 45;
	}

	/** Glissière au pas n (s = n·RAIL_STEP) : besoin brut dilaté de ±16 m (comble les petits trous). */
	railAt(n: number, side: number): boolean {
		if (n < 0) return false;
		if (n >= this.rails.length) {
			const next = new Uint8Array(Math.max(1024, (n + 1) * 2));
			next.set(this.rails);
			this.rails = next;
		}
		let v = this.rails[n];
		if (!(v & 0x80)) {
			v = 0x80;
			for (const sd of [-1, 1]) {
				for (let m = n - 4; m <= n + 4; m++) {
					if (m >= 0 && this.railRaw(m, sd)) {
						v |= sd < 0 ? 1 : 2;
						break;
					}
				}
			}
			this.rails[n] = v;
		}
		return (v & (side < 0 ? 1 : 2)) !== 0;
	}

	/** Glissière en s (pas le plus proche). */
	rail(s: number, side: number): boolean {
		return this.railAt(Math.round(s / RAIL_STEP), side);
	}

	private offs = [new Float32Array(0), new Float32Array(0)];

	/** [obstacle dur, lisière] au pas n, au-delà du bord de l'accotement (m). Mis en cache. */
	private offsets(n: number, side: number): Float32Array {
		const k = side < 0 ? 0 : 1;
		let a = this.offs[k];
		if (2 * n + 1 >= a.length) {
			const b = new Float32Array(Math.max(2048, (n + 1) * 4)).fill(NaN);
			b.set(a);
			this.offs[k] = a = b;
		}
		if (Number.isNaN(a[2 * n])) {
			const s = n * RAIL_STEP;
			const cliff = this.cliff(s, side, this.slope(s, side)) > 0.25;
			const tree = cliff ? FLAT + 1 : this.treeline(s, side);
			let wall = this.railAt(n, side) ? RAIL_OFF - 0.08 : cliff ? FLAT + 0.2 : tree;
			// Intérieur d'un virage serré : le mur reste bien en deçà du centre de courbure.
			const tr = this.track;
			tr.ensure(s + 8);
			let km = 0;
			for (let o = -8; o <= 8; o += 4) {
				const k = s + o < 0 ? 0 : tr.kappaAt(s + o);
				if (k * side > km) km = k * side;
			}
			if (km > 1e-4) {
				const i = Math.round((s + PRE) / DS);
				const cap = 0.7 / km - (tr.w[i] / 2 + tr.gw[i]);
				if (wall > cap) wall = Math.max(cap, Math.min(wall, 0.6));
			}
			a[2 * n] = wall;
			a[2 * n + 1] = tree;
		}
		return a;
	}

	/** Obstacle dur au pas n (glissière, paroi ou lisière), au-delà du bord de l'accotement. */
	wallOff(n: number, side: number): number {
		if (n < 0) return 0.3;
		return this.offsets(n, side)[2 * n];
	}

	/** Distance minimale d'un arbre ou d'un rocher au bord de l'accotement, au pas n. */
	treeOff(n: number, side: number): number {
		if (n < 0) return 6;
		return this.offsets(n, side)[2 * n + 1];
	}

	/**
	 * Largeur du bas-côté (au-delà de l'accotement) où le terrain reste à -SHELF_DROP au plus : jusqu'à
	 * l'obstacle dur plus une maille de terrain en diagonale, pour que l'interpolation n'aille pas
	 * chercher le remblai. Enveloppe lipschitzienne (0,5 m/m) : continue le long de la route.
	 */
	shelf(s: number, side: number): number {
		const n = Math.round(s / RAIL_STEP);
		let v = 0;
		for (let m = n - 6; m <= n + 6; m++) {
			const c = this.wallOff(m, side) + 4 - 0.5 * Math.abs(s - m * RAIL_STEP);
			if (c > v) v = c;
		}
		return v;
	}

	/**
	 * Distance (≥ 0) de l'obstacle dur depuis l'axe, côté `side` : glissière, paroi ou lisière.
	 * `edge` = demi-largeur revêtue + accotement en s.
	 */
	wall(s: number, side: number, edge: number): number {
		return edge + this.wallOff(Math.round(s / RAIL_STEP), side);
	}
}

/** Profondeur max du bas-côté sous le bord de l'accotement, m. */
export const SHELF_DROP = 0.25;
/** Rampe dessinée avec la chaussée au-delà de l'accotement : largeur et descente, m. */
export const SKIRT_W = 1.0;
export const SKIRT_DROP = 0.3;
