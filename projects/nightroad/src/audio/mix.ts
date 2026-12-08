// Correspondance état de la voiture → niveaux et paramètres du mixage. Logique pure, testée.
import type { CarSpecs, Surface } from '../core/types';

const clamp = (v: number, lo: number, hi: number) => (v < lo ? lo : v > hi ? hi : v);
export const smoothstep = (a: number, b: number, x: number) => {
	const t = clamp((x - a) / (b - a), 0, 1);
	return t * t * (3 - 2 * t);
};

export interface EngineTargets {
	rpm: number;
	load: number;
	vtec: number;
	limiter: number;
	/** Gain de sortie du moteur (monte un peu avec le régime). */
	gain: number;
	/** Plage de régime de la voiture courante : le timbre se répartit dessus. */
	idleRpm: number;
	redlineRpm: number;
}

export function newEngineTargets(): EngineTargets {
	return { rpm: 800, load: 0, vtec: 0, limiter: 0, gain: 0, idleRpm: 800, redlineRpm: 8000 };
}

/**
 * `shiftDip` 0..1 : creux de charge pendant un passage de rapport (1 = au plus fort).
 * Remplit et rend `out`.
 */
export function engineTargets(
	rpm: number,
	throttle: number,
	specs: Readonly<CarSpecs>,
	shiftDip: number,
	out: EngineTargets,
): EngineTargets {
	const r = Math.max(0, rpm);
	const n = clamp((r - specs.idleRpm) / Math.max(1, specs.redlineRpm - specs.idleRpm), 0, 1);
	// Au ralenti le moteur tire un peu (il faut le garder en vie) : jamais tout à fait à vide.
	const idleLoad = 0.16 * (1 - smoothstep(0, 0.25, n));
	const load = Math.max(clamp(throttle, 0, 1), idleLoad) * (1 - 0.75 * clamp(shiftDip, 0, 1));
	out.rpm = r;
	out.load = load;
	// Came haute : au-dessus du seuil, d'autant plus franche que la charge est forte. Pas de VTEC, pas de bascule.
	const vt = specs.vtecRpm;
	out.vtec = vt !== null && r >= vt ? 0.3 + 0.7 * smoothstep(0.1, 0.6, load) : 0;
	out.limiter = r >= specs.redlineRpm - 60 && throttle > 0.3 ? 1 : 0;
	out.gain = 0.72 + 0.38 * n;
	out.idleRpm = specs.idleRpm;
	out.redlineRpm = specs.redlineRpm;
	return out;
}

/** Crissement : glisse franche, à une vitesse suffisante, roues au sol. */
export function squealLevel(slip: number, speed: number, airborne: boolean, surface: Surface): number {
	if (airborne) return 0;
	const s = smoothstep(0.12, 0.7, slip) * smoothstep(0.5, 6, Math.abs(speed));
	return s * (surface === 'asphalt' ? 1 : surface === 'gravel' ? 0.2 : 0.08);
}

/** Roulement des pneus (grondement), selon la vitesse et le revêtement. */
export function rollLevel(speed: number, airborne: boolean, surface: Surface): number {
	if (airborne) return 0;
	const v = Math.pow(clamp(Math.abs(speed) / 28, 0, 1), 0.75);
	return v * (surface === 'asphalt' ? 1 : surface === 'gravel' ? 0.75 : 0.55);
}

/** Crépitement du gravier. */
export function gravelLevel(speed: number, airborne: boolean, surface: Surface): number {
	if (airborne || surface !== 'gravel') return 0;
	return smoothstep(0.3, 9, Math.abs(speed));
}

/** Frottement de l'herbe. */
export function grassLevel(speed: number, airborne: boolean, surface: Surface): number {
	if (airborne || surface !== 'grass') return 0;
	return smoothstep(0.3, 12, Math.abs(speed));
}

/** Vent : en carré de la vitesse, plafonné. */
export function windLevel(speed: number): number {
	const v = clamp(Math.abs(speed) / 42, 0, 1.3);
	return v * v;
}

/** Choc : rien sous 0,6 m/s, plein à 14 m/s. */
export function thudLevel(impact: number): number {
	return smoothstep(0.6, 14, impact);
}
