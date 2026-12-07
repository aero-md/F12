// Catalogue des voitures jouables. Zone du chef : la zone voiture le lit pour charger les modèles,
// le cockpit pour le choix dans les réglages et les crédits.
// Choix COSMÉTIQUE pour l'instant : même physique pour toutes. Plus tard, chaque voiture aura son
// comportement selon sa transmission (`drivetrain`).
import type { CarModelId } from './types';

export interface CarCredit {
	title: string;
	author: string;
	url: string;
	license: string;
	licenseUrl: string;
	/** Modifications apportées (exigé par CC BY). */
	changes: string;
}

export interface CarModelInfo {
	id: CarModelId;
	/** Nom affiché dans les réglages. */
	label: string;
	/** Transmission réelle. FF : traction, moteur avant. FR : propulsion, moteur avant. RR : propulsion, moteur arrière. */
	drivetrain: 'FF' | 'FR' | 'RR';
	/** Fichier servi, relatif à la racine du jeu (public/). */
	file: string;
	/** Longueur hors tout réelle, m : sert à mettre le modèle à l'échelle. */
	length: number;
	credit: CarCredit;
}

const CC_BY = { license: 'CC BY 4.0', licenseUrl: 'https://creativecommons.org/licenses/by/4.0/' } as const;
const CHANGES = 'converti en GLB, simplifié et mis en couleur pour Night Road';

export const CAR_MODELS: readonly CarModelInfo[] = Object.freeze([
	{
		id: 'civic',
		label: 'Honda Civic Type R (EK9)',
		drivetrain: 'FF',
		file: 'models/civic.glb',
		length: 4.18,
		credit: { title: 'Honda Civic Type R (EK9)', author: 'whega', url: 'https://www.thingiverse.com/thing:5101050', ...CC_BY, changes: CHANGES },
	},
	{
		id: 'bmw',
		label: 'BMW M3 (E36)',
		drivetrain: 'FR',
		file: 'models/bmw.glb',
		length: 4.43,
		credit: { title: 'BMW M3 E36', author: 'whega', url: 'https://www.thingiverse.com/thing:5087425', ...CC_BY, changes: CHANGES },
	},
	{
		id: 'porsche',
		label: 'Porsche 911 RWB (964)',
		drivetrain: 'RR',
		file: 'models/porsche.glb',
		length: 4.25,
		credit: { title: 'RWB Porsche 911 (964) Turbo', author: 'whega', url: 'https://www.thingiverse.com/thing:5148987', ...CC_BY, changes: CHANGES },
	},
]);

export const CAR_MODEL_IDS: readonly CarModelId[] = CAR_MODELS.map((m) => m.id);

export function carModel(id: CarModelId): CarModelInfo {
	return CAR_MODELS.find((m) => m.id === id) ?? CAR_MODELS[0];
}
