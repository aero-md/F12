// Préréglages de qualité de la zone nuit. Pur : testable sans WebGL.
import type { Quality } from '../core/types';

export interface NightPreset {
	/** Plafond du pixel ratio effectif. */
	maxPixelRatio: number;
	/** Rendu HDR hors écran + bloom + composite (tone mapping, vignette, grain). Sinon rendu direct. */
	post: boolean;
	/** Échantillons MSAA du rendu HDR (0 = aucun). */
	msaa: number;
	/** Niveaux de la chaîne de bloom (0 = pas de bloom). */
	bloomMips: number;
	/** Ombres portées des phares. */
	shadows: boolean;
	shadowMapSize: number;
	/** Densité du FogExp2. */
	fogDensity: number;
	/** Amplitude du grain (sortie sRGB). */
	grain: number;
	/** Détail du ciel : 0 = une couche d'étoiles et bruit léger, 1 = complet. */
	skyDetail: 0 | 1;
}

export const PRESETS: Readonly<Record<Quality, Readonly<NightPreset>>> = Object.freeze({
	low: Object.freeze({
		maxPixelRatio: 1,
		post: false,
		msaa: 0,
		bloomMips: 0,
		shadows: false,
		shadowMapSize: 512,
		fogDensity: 0.0105,
		grain: 0,
		skyDetail: 0,
	}),
	medium: Object.freeze({
		maxPixelRatio: 1.25,
		post: true,
		msaa: 4,
		bloomMips: 5,
		shadows: false,
		shadowMapSize: 512,
		fogDensity: 0.0085,
		grain: 0.012,
		skyDetail: 1,
	}),
	high: Object.freeze({
		maxPixelRatio: 2,
		post: true,
		msaa: 4,
		bloomMips: 6,
		shadows: true,
		shadowMapSize: 1024,
		fogDensity: 0.0072,
		grain: 0.012,
		skyDetail: 1,
	}),
});

/** Pixel ratio effectif : devicePixelRatio plafonné par la qualité, jamais sous 0,5. */
export function effectivePixelRatio(q: Quality, dpr: number): number {
	const d = Number.isFinite(dpr) && dpr > 0 ? dpr : 1;
	return Math.max(0.5, Math.min(d, PRESETS[q].maxPixelRatio));
}

/** Tailles (px) des niveaux de bloom : moitié de la résolution, puis divisions par 2. */
export function bloomSizes(width: number, height: number, mips: number): [number, number][] {
	const out: [number, number][] = [];
	let w = width;
	let h = height;
	for (let i = 0; i < mips; i++) {
		w = Math.max(1, Math.floor(w / 2));
		h = Math.max(1, Math.floor(h / 2));
		out.push([w, h]);
	}
	return out;
}
