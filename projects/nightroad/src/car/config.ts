// Réglages visuels de la voiture : peintures et intensité des optiques.
import type { CarModelId } from '../core/types';

/** Teintes d'époque de la Civic EK (codes Honda). */
export const PAINTS = Object.freeze({
	/** Rouge Milano, R-81. */
	milanoRed: 0x9c1119,
	/** Blanc Championship, NH-0 : celui des Type R. */
	championshipWhite: 0xe9e6dc,
	/** Gris Vogue métallisé. */
	vogueSilver: 0x8c9198,
});

/** Couleur de caisse de la low-poly (repli) : changer ici. */
export const PAINT_COLOR: number = PAINTS.championshipWhite;

/** Teinte d'époque de chaque modèle GLB. */
export const MODEL_PAINT: Readonly<Record<CarModelId, number>> = Object.freeze({
	civic: PAINTS.championshipWhite,
	/** Bleu Estoril métallisé, la teinte de lancement de la M3 E36 (éclairci pour rester lisible la nuit). */
	bmw: 0x3a62b4,
	/** Rouge Indien (Guards Red), la teinte emblématique de la 964. */
	porsche: 0xb3141c,
});

/** Intensités émissives (le bloom de la nuit démarre vers 1,1). */
export const LIGHTS = Object.freeze({
	headLow: 2.4,
	headHigh: 4.2,
	/** Veilleuses arrière, puis feux stop. */
	tailRunning: 0.85,
	tailBrake: 3.4,
	/** Troisième feu stop (becquet) : éteint hors freinage. */
	brake3: 3.2,
	reverse: 2.8,
	/** Éclaireur de plaque. */
	plate: 0.3,
});
