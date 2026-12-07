// Réglages artistiques de la nuit : couleurs, intensités, directions. Un seul endroit à toucher.
// Couleurs en hex sRGB (converties en linéaire par THREE.Color). Intensités physiques de three :
// candelas pour les spots et points, lux pour la lune et l'hémisphère.
// En dev, `nightroad.night.tune` est cet objet : on peut le modifier à chaud depuis la console.

export const TUNE = {
	exposure: 1.0,

	/* Ciel */
	zenith: 0x020409,
	horizon: 0x101b31,
	fog: 0x060a13,
	/** Crêtes lointaines : entre le brouillard et l'horizon. */
	farRidgeMix: 0.38,
	/** Disque lunaire (HDR, multiplié par moonDisc). */
	moonColor: 0xdde6ff,
	moonDisc: 2.2,
	moonGlow: 0x6f86c0,
	milkyWay: 1,
	stars: 1,

	/* Lumière d'ambiance */
	moonLight: 0x9fb6ff,
	moonIntensity: 0.9,
	hemiSky: 0x2a3b5e,
	hemiGround: 0x08090b,
	hemiIntensity: 0.9,

	/* Phares (halogène blanc chaud) */
	headlight: 0xffdcb4,
	lowCd: 80000,
	highCd: 160000,
	lowDistance: 110,
	highDistance: 280,
	/** Demi-angle du cône (rad), identique en codes et pleins phares : la texture fait le motif. */
	beamAngle: 0.68,
	penumbra: 0.15,

	/* Feux arrière : point rouge derrière la voiture */
	tail: 0xff1808,
	tailCd: 6,
	brakeCd: 16,
	reverse: 0xeef0ff,
	reverseCd: 16,

	/* Contre-jour : spot froid au-dessus et en arrière, visé sur la caisse, pour que la voiture vue
	   de derrière ne soit pas un trou noir (toit, lunette, hayon) sans allumer la route autour. */
	fill: 0x8aa0d6,
	fillCd: 8,
	/** Position du contre-jour dans le repère de la voiture : hauteur, recul (m). */
	fillUp: 2.4,
	fillBack: 4.0,
	/** Demi-angle du cône (rad) : couvre la caisse, pas la route derrière. */
	fillAngle: 0.38,

	/* Post-traitement */
	/** Seuil au-dessus des surfaces éclairées courantes : bloom surtout sur optiques, stop et
	    rétroréfléchissants (feux de position à peine, parois en pleins phares un peu). */
	bloomStrength: 0.5,
	bloomThreshold: 1.5,
	bloomKnee: 1.0,
	vignette: 0.32,
};

export type Tune = typeof TUNE;

/** Direction de la lune (unitaire, monde) : ~16° au-dessus de l'horizon. */
export const MOON_DIR: readonly [number, number, number] = normalize3(-0.48, 0.28, -0.83);
/** Normale du plan de la Voie lactée (la bande suit le grand cercle perpendiculaire). */
export const MILKY_NORMAL: readonly [number, number, number] = normalize3(0.62, 0.45, -0.64);

function normalize3(x: number, y: number, z: number): [number, number, number] {
	const l = Math.hypot(x, y, z);
	return [x / l, y / l, z / l];
}
