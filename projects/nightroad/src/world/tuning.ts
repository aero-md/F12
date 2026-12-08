// Réglages en direct de la zone route (panneau `?tune`, voir core/tune.ts). Multiplicateurs autour
// de 1, relus à chaque frame par les mondes vivants. Enregistrés une seule fois (module), pour que
// « Nouvelle route » ne duplique pas les curseurs.
import { registerTune } from '../core/tune';

export const WORLD_TUNE = {
	/** Herbe : densité des touffes. Reconstruit l'herbe des dalles proches. */
	densité: 1,
	/** Herbe : portée (× celle de la qualité). */
	portée: 1,
	/** Herbe : hauteur des touffes. */
	hauteur: 1,
	/** Herbe : amplitude du vent. */
	vent: 1,
	/** Textures : contraste du détail (0 = aplats d'origine). */
	contraste: 1,
	/** Textures : relief (gravillons, cailloux). */
	relief: 1,
	/** Textures : échelle du détail fin. Hors puissances de 2, raccords visibles tous les 1024 m. */
	échelle: 1,
};

const rebuild = new Set<() => void>();

/** Appelé quand l'herbe doit être reconstruite (densité changée). Rend la fonction de désabonnement. */
export function onGrassRebuild(fn: () => void): () => void {
	rebuild.add(fn);
	return () => rebuild.delete(fn);
}

let lastDensity = WORLD_TUNE.densité;
registerTune('Monde · Herbe', WORLD_TUNE, { densité: [0, 2, 0.05], portée: [0.25, 2, 0.05], hauteur: [0.3, 2.5, 0.05], vent: [0, 3, 0.05] }, () => {
	if (WORLD_TUNE.densité === lastDensity) return;
	lastDensity = WORLD_TUNE.densité;
	for (const fn of rebuild) fn();
});
registerTune('Monde · Textures', WORLD_TUNE, { contraste: [0, 2, 0.05], relief: [0, 3, 0.05], échelle: [0.25, 4, 0.25] });
