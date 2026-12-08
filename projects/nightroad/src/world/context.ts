// Ce que partagent les morceaux de route et les dalles de terrain.
import type { Quality } from '../core/types';
import type { GrassAssets } from './grass';
import type { WorldMaterials } from './materials';
import type { Models } from './models';
import type { Profile } from './profile';
import type { Terrain } from './terrain';
import type { Track } from './track';

export interface QualityParams {
	/** Portée de génération devant la voiture, m. */
	ahead: number;
	/** Bande de terrain de part et d'autre de la route, m. */
	band: number;
	/** Maille du semis d'arbres, m (plus petit = plus dense). */
	treeCell: number;
	/** Maille du semis de rochers, m. */
	rockCell: number;
	/** Portée de l'herbe autour de la caméra, m (0 = pas d'herbe). */
	grass: number;
	/** Multiplicateur de densité des touffes. */
	grassDensity: number;
	/** Filtrage anisotrope des textures (borné par le GPU). */
	aniso: number;
}

export const QUALITY: Record<Quality, QualityParams> = {
	low: { ahead: 500, band: 100, treeCell: 8.5, rockCell: 16, grass: 0, grassDensity: 0, aniso: 4 },
	medium: { ahead: 650, band: 130, treeCell: 6.5, rockCell: 13, grass: 50, grassDensity: 1, aniso: 8 },
	high: { ahead: 800, band: 150, treeCell: 5.2, rockCell: 11, grass: 78, grassDensity: 1.25, aniso: 16 },
};

export interface Ctx {
	seed: number;
	track: Track;
	profile: Profile;
	terrain: Terrain;
	mats: WorldMaterials;
	models: Models;
	grass: GrassAssets;
	q: QualityParams;
}
