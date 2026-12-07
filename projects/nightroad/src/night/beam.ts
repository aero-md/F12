// Motifs de faisceau des phares, en intensité relative (≈ 1 au maximum). Pur, sans three : testable.
// Angles en degrés depuis l'axe -Z de l'optique : h horizontal (+ = droite), v vertical (+ = haut).
// Conduite à droite : la coupure des codes remonte de 15° côté accotement (droite).

export type BeamFn = (h: number, v: number) => number;

/** Coupure horizontale des codes, côté gauche, en degrés (≈ 1 % de plongée). */
export const LOW_CUTOFF_DEG = -0.57;
const KICK_SLOPE = Math.tan((15 * Math.PI) / 180);
const KICK_TOP_DEG = 0.6;

const clamp01 = (x: number) => (x < 0 ? 0 : x > 1 ? 1 : x);
function smoothstep(e0: number, e1: number, x: number): number {
	const t = clamp01((x - e0) / (e1 - e0));
	return t * t * (3 - 2 * t);
}

/** Hauteur de la coupure des codes selon l'angle horizontal. */
export function lowCutoffDeg(h: number): number {
	return h <= 0 ? LOW_CUTOFF_DEG : Math.min(LOW_CUTOFF_DEG + h * KICK_SLOPE, KICK_TOP_DEG);
}

/**
 * Codes. Sous la coupure, l'intensité décroît vers le bas en ~1/v^2,3 : la route reste lisible
 * jusqu'à 50-60 m au lieu d'être brûlée devant le pare-chocs. Le point chaud est
 * étroit près de la coupure et s'élargit vers le bas (accotements éclairés dans les virages).
 */
export const lowBeam: BeamFn = (h, v) => {
	const cut = lowCutoffDeg(h);
	const below = smoothstep(cut + 0.12, cut - 0.2, v);
	const prof = Math.pow(0.8 / Math.max(-v, 0.8), 2.3);
	const s = clamp01((-v - 0.5) / 4.5);
	const sigma = 9 + 23 * s;
	const hot = Math.exp(-(((h - 1.5) / sigma) ** 2));
	// Étalement latéral : seulement vers le bas (champ proche), jamais à hauteur de coupure.
	const spread = 0.35 * s * Math.sqrt(s) * Math.exp(-((h / 40) ** 4));
	// La remontée à droite éclaire l'accotement plus loin, mais moins fort que le cœur du faisceau.
	const kick = 1 - 0.45 * smoothstep(LOW_CUTOFF_DEG - 0.1, LOW_CUTOFF_DEG + 0.5, v);
	const core = prof * Math.max(hot, spread) * kick;
	// Au-dessus de la coupure : un peu de lumière parasite, pour deviner les arbres.
	const glare = 0.012 * Math.exp(-((h / 18) ** 2)) * Math.exp(-Math.max(v - cut, 0) / 5);
	return core * below + glare * (1 - below);
};

/**
 * Pleins phares : point chaud centré juste sous l'horizon, longue portée, plus un lobe moyen.
 * `lowShare` = part des codes conservée (rapport des intensités), pour garder le champ proche.
 */
export function highBeam(lowShare: number): BeamFn {
	return (h, v) => {
		const dv = v + 0.35;
		const hot = Math.exp(-((h / 5.5) ** 2) - (dv / (dv < 0 ? 1.1 : 1.6)) ** 2);
		const dv2 = v + 0.8;
		const mid = 0.22 * Math.exp(-((h / 15) ** 2) - (dv2 / (dv2 < 0 ? 1.6 : 3.2)) ** 2);
		return Math.max(hot, mid) + lowShare * lowBeam(h, v);
	};
}

/**
 * Échantillonne un motif sur la grille d'une SpotLight.map : la texture couvre le frustum carré
 * de demi-angle `angle` (rad) de l'ombre du spot. Ligne 0 = bas, colonne 0 = gauche.
 */
export function sampleBeam(fn: BeamFn, angle: number, width: number, height: number): Float32Array {
	const t = Math.tan(angle);
	const out = new Float32Array(width * height);
	const r2d = 180 / Math.PI;
	for (let j = 0; j < height; j++) {
		const y = (((j + 0.5) / height) * 2 - 1) * t;
		for (let i = 0; i < width; i++) {
			const x = (((i + 0.5) / width) * 2 - 1) * t;
			const h = Math.atan(x) * r2d;
			const v = Math.atan2(y, Math.sqrt(1 + x * x)) * r2d;
			out[j * width + i] = Math.max(0, fn(h, v));
		}
	}
	return out;
}
