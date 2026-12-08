// Profils des voitures jouables : moteur, boîte, gabarit, tenue de route. La physique (dynamics.ts)
// et la boîte (drivetrain.ts) lisent le profil courant ; setModel en change à chaud.
// Ordres de grandeur réels, arrondis pour une conduite arcade.
import type { CarModelId, CarSpecs } from '../core/types';

export type Drive = 'FF' | 'FR' | 'RR';

export interface Powertrain {
	idle: number;
	/** Bascule de came VTEC, null sans VTEC. */
	vtec: number | null;
	/** Rupteur : le limiteur coupe ici. */
	redline: number;
	/** Régime de calage du convertisseur à pleine charge. */
	stall: number;
	/** Courbe de couple à pleine charge (N·m). */
	torqueRpm: readonly number[];
	torqueNm: readonly number[];
	/** Frein moteur au rupteur, N·m. */
	engineBrake: number;
	/** Rapports avant, du 1er au dernier. */
	ratios: readonly number[];
	reverse: number;
	final: number;
	efficiency: number;
	/** Rayon de roulement, m. */
	wheelRadius: number;
	/** Limiteur de vitesse électronique (m/s), Infinity sinon. */
	governor: number;
}

export interface Chassis {
	mass: number;
	wheelbase: number;
	/** Demi-voie, centre des roues. */
	halfTrack: number;
	/** Part du poids sur l'avant, à l'arrêt. */
	frontWeight: number;
	cgHeight: number;
	/** Cx·S, m². */
	dragArea: number;
	/** Coefficient de résistance au roulement sur l'asphalte. */
	rolling: number;
	/** Gabarit contre les murs : demi-largeur, porte-à-faux depuis l'origine (milieu de l'empattement). */
	halfWidth: number;
	front: number;
	rear: number;
	/** Rayon de giration en lacet (inertie = m·k²) : grand = effet pendule. */
	yawRadius: number;
}

export interface Handling {
	drive: Drive;
	/** Adhérence de référence sur l'asphalte. */
	grip: number;
	/** Adhérence relative de l'arrière (pneus plus larges = plus stable). */
	rearGrip: number;
	/** Angle de dérive au pic d'adhérence, avant et arrière, rad. */
	frontPeak: number;
	rearPeak: number;
	/** Dérive de la caisse au-delà de laquelle l'aide ramène la voiture, rad. */
	slideLimit: number;
}

export interface CarProfile {
	id: CarModelId;
	power: Powertrain;
	chassis: Chassis;
	handling: Handling;
	specs: Readonly<CarSpecs>;
}

const kmh = (v: number) => v / 3.6;

function profile(id: CarModelId, power: Powertrain, chassis: Chassis, handling: Handling, topSpeed: number): CarProfile {
	return Object.freeze({
		id,
		power: Object.freeze(power),
		chassis: Object.freeze(chassis),
		handling: Object.freeze(handling),
		specs: Object.freeze({ idleRpm: power.idle, redlineRpm: power.redline, vtecRpm: power.vtec, gearCount: power.ratios.length, topSpeed }),
	});
}

/** Honda Civic Type R EK9 : B16B 185 ch à 8 200, ~1 070 kg, traction. */
export const CIVIC = profile(
	'civic',
	{
		idle: 900,
		vtec: 5800,
		redline: 8700,
		stall: 2900,
		torqueRpm: [0, 900, 2000, 3000, 4000, 5000, 5700, 5800, 6500, 7500, 8200, 8700, 9300],
		torqueNm: [80, 100, 118, 128, 134, 136, 133, 147, 154, 160, 158, 145, 100],
		engineBrake: 30,
		ratios: [3.23, 2.105, 1.458, 1.107, 0.848],
		reverse: 2.9,
		final: 4.4,
		efficiency: 0.9,
		wheelRadius: 0.297,
		governor: Infinity,
	},
	{ mass: 1070, wheelbase: 2.635, halfTrack: 0.72, frontWeight: 0.62, cgHeight: 0.5, dragArea: 0.62, rolling: 0.011, halfWidth: 0.85, front: 2.17, rear: 2.01, yawRadius: 1.2 },
	{ drive: 'FF', grip: 1.05, rearGrip: 1.06, frontPeak: 0.13, rearPeak: 0.11, slideLimit: 0.36 },
	kmh(230),
);

/** BMW M3 E36 3.2 : S50 321 ch à 7 400, ~1 460 kg, propulsion, bridée à 255 km/h. */
export const BMW = profile(
	'bmw',
	{
		idle: 800,
		vtec: null,
		redline: 7600,
		stall: 2600,
		torqueRpm: [0, 800, 1500, 2500, 3250, 4500, 6000, 7000, 7400, 7600, 8200],
		torqueNm: [200, 240, 285, 335, 350, 345, 330, 315, 300, 285, 200],
		engineBrake: 45,
		ratios: [4.23, 2.51, 1.67, 1.23, 1.0, 0.83],
		reverse: 3.7,
		final: 3.15,
		efficiency: 0.9,
		wheelRadius: 0.315,
		governor: kmh(255),
	},
	{ mass: 1460, wheelbase: 2.707, halfTrack: 0.71, frontWeight: 0.5, cgHeight: 0.5, dragArea: 0.66, rolling: 0.011, halfWidth: 0.86, front: 2.12, rear: 2.31, yawRadius: 1.3 },
	{ drive: 'FR', grip: 1.08, rearGrip: 1.04, frontPeak: 0.13, rearPeak: 0.11, slideLimit: 0.4 },
	kmh(255),
);

/** Porsche 964 Turbo RWB : flat-6 turbo ~360 ch, ~1 470 kg (40/60), propulsion moteur arrière. */
export const PORSCHE = profile(
	'porsche',
	{
		idle: 900,
		vtec: null,
		redline: 6800,
		stall: 2500,
		torqueRpm: [0, 900, 2000, 2800, 3500, 4200, 5000, 5500, 6200, 6800, 7300],
		torqueNm: [180, 200, 240, 320, 450, 520, 500, 470, 420, 360, 250],
		engineBrake: 50,
		ratios: [3.15, 1.79, 1.27, 0.97, 0.76],
		reverse: 3.0,
		final: 3.44,
		efficiency: 0.9,
		wheelRadius: 0.331,
		governor: Infinity,
	},
	{ mass: 1470, wheelbase: 2.261, halfTrack: 0.74, frontWeight: 0.4, cgHeight: 0.48, dragArea: 0.74, rolling: 0.011, halfWidth: 0.93, front: 2.05, rear: 2.2, yawRadius: 1.42 },
	{ drive: 'RR', grip: 1.1, rearGrip: 1.12, frontPeak: 0.13, rearPeak: 0.11, slideLimit: 0.43 },
	kmh(280),
);

export const PROFILES: Readonly<Record<CarModelId, CarProfile>> = Object.freeze({ civic: CIVIC, bmw: BMW, porsche: PORSCHE });

export function profileOf(id: CarModelId): CarProfile {
	return PROFILES[id] ?? CIVIC;
}
