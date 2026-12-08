// Réglages de la zone effets : constantes artistiques (curseurs `?tune`) et préréglages de qualité.
// Les objets sont modifiés en place par le panneau : le code les relit à chaque usage.
import type { Quality, Surface } from '../core/types';
import { registerTune } from '../core/tune';

export const TRACES = {
	/** Glisse d'un pneu au-delà de laquelle il marque (un drift donne ~0,34 à l'avant, 0,9 à l'arrière). */
	seuil: 0.3,
	/** Opacité à glisse maximale. */
	opacite: 0.85,
	/** Largeur du ruban, m (≈ largeur de pneu). */
	largeur: 0.21,
	/** Âge (s) au-delà duquel une trace s'efface lentement (une minute de fondu). */
	vie: 180,
	/** Multiplicateur des distances de fondu (caméra → trace). */
	distance: 1,
};

export const SMOKE = {
	/** Glisse au-delà de laquelle un pneu fume. */
	seuil: 0.55,
	/** Opacité d'une bouffée à glisse maximale. */
	opacite: 0.24,
	vieMin: 1.5,
	vieMax: 3,
	/** Bouffées par seconde et par roue à glisse maximale (× préréglage de qualité). */
	densite: 22,
	/** Multiplicateur de taille des bouffées. */
	taille: 1,
	/** Vitesse de montée, m/s. */
	montee: 0.3,
	/** Gains de l'éclairage simulé : phares, feux arrière, ambiance (lune, rebond de la route). */
	phares: 1,
	feux: 1,
	ambiance: 1,
};

registerTune('Effets · Traces', TRACES, {
	seuil: [0.05, 0.95, 0.01],
	opacite: [0, 1, 0.01],
	largeur: [0.08, 0.4, 0.01],
	vie: [5, 600, 1],
	distance: [0.3, 3, 0.05],
});

registerTune('Effets · Fumée', SMOKE, {
	seuil: [0.1, 0.98, 0.01],
	opacite: [0, 0.6, 0.005],
	vieMin: [0.3, 4, 0.05],
	vieMax: [0.5, 6, 0.05],
	densite: [0, 80, 1],
	taille: [0.2, 3, 0.05],
	montee: [0, 1.5, 0.01],
	phares: [0, 4, 0.05],
	feux: [0, 4, 0.05],
	ambiance: [0, 4, 0.05],
});

export interface FxPreset {
	/** Segments de traces gardés (toutes roues confondues). */
	traceSegments: number;
	/** Longueur d'un segment validé, m. */
	segmentLength: number;
	/** Fondu des traces avec la distance à la caméra : début, fin (m). */
	fadeNear: number;
	fadeFar: number;
	/** Bouffées de fumée vivantes au plus (0 = pas de fumée). */
	smokeParticles: number;
	/** Multiplicateur du débit de fumée. */
	smokeRate: number;
}

export const PRESETS: Readonly<Record<Quality, Readonly<FxPreset>>> = Object.freeze({
	low: Object.freeze({ traceSegments: 700, segmentLength: 0.5, fadeNear: 35, fadeFar: 70, smokeParticles: 48, smokeRate: 0.35 }),
	medium: Object.freeze({ traceSegments: 2400, segmentLength: 0.3, fadeNear: 60, fadeFar: 120, smokeParticles: 224, smokeRate: 1 }),
	high: Object.freeze({ traceSegments: 4800, segmentLength: 0.22, fadeNear: 80, fadeFar: 170, smokeParticles: 384, smokeRate: 1.3 }),
});

/** Capacités maximales (tampons alloués une fois pour toutes). */
export const MAX_SEGMENTS = Math.max(...Object.values(PRESETS).map((p) => p.traceSegments));
export const MAX_PARTICLES = Math.max(...Object.values(PRESETS).map((p) => p.smokeParticles));

/** Couleurs (sRGB) des traces par revêtement : gomme, terre retournée, herbe écrasée. */
export const MARK_COLOR: Readonly<Record<Surface, number>> = { asphalt: 0x0b0b0c, gravel: 0x2e2216, grass: 0x1c2410 };
/** Opacité relative par revêtement. */
export const MARK_ALPHA: Readonly<Record<Surface, number>> = { asphalt: 0.9, gravel: 0.75, grass: 0.8 };
/** Couleur (sRGB) de la fumée : blanc-gris sur l'asphalte, poussière brune ailleurs. */
export const SMOKE_COLOR: Readonly<Record<Surface, number>> = { asphalt: 0xd4d6dc, gravel: 0x8a7457, grass: 0x6f6448 };

/** Opacité d'une trace (0..1) selon la glisse : nulle au seuil, pleine à glisse 1. */
export function markStrength(slip: number, threshold: number): number {
	if (slip <= threshold) return 0;
	const t = Math.min(1, (slip - threshold) / Math.max(1e-3, 1 - threshold));
	return Math.sqrt(t);
}
