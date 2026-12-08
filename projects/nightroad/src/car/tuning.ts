// Réglages en direct de la zone voiture (panneau `?tune`, voir core/tune.ts). Les objets sont ceux
// que lit la physique à chaque pas : un curseur change la conduite tout de suite. Chaque voiture a ses
// propres objets (profiles.ts) : changer de voiture garde les réglages de chacune.
// Sans `?tune`, registerTune ne fait rien.
import { registerTune } from '../core/tune';
import { ASSIST, STEERING, SUSPENSION, WALL } from './dynamics';
import { PROFILES } from './profiles';

const NAMES = { civic: 'Civic', bmw: 'BMW', porsche: 'Porsche' } as const;

for (const p of Object.values(PROFILES)) {
	const car = `Voiture · ${NAMES[p.id]}`;
	registerTune(`${car} · Tenue`, p.handling, {
		grip: [0.5, 2, 0.01],
		front: [0.5, 1.5, 0.01],
		rear: [0.5, 1.5, 0.01],
		rearGrip: [0.6, 1.6, 0.01],
		slideLimit: [0.15, 0.8, 0.01],
	});
	registerTune(`${car} · Moteur et caisse`, p.power, { torqueScale: [0.3, 2.5, 0.01] });
	// Hauteur du centre de gravité : transfert de charge (motricité, tangage, roulis).
	registerTune(`${car} · Moteur et caisse`, p.chassis, { cgHeight: [0.25, 0.9, 0.01] });
	registerTune(`${car} · Glisse`, p.drift, {
		trail: [0, 1.2, 0.01],
		onset: [0.5, 15, 0.1],
		recover: [0.3, 8, 0.1],
		power: [0, 1.2, 0.01],
		over: [0, 4, 0.05],
		yawW: [2, 30, 0.5],
		yawZ: [0.2, 1.5, 0.01],
	});
	registerTune(`${car} · Rattrapage`, p.drift, {
		assist: [0, 8, 0.05],
		assistMax: [0.1, 1, 0.01],
		exitRecover: [0, 8, 0.1],
	});
	registerTune(`${car} · Glisse intelligente`, p.drift, { smart: [0, 0.8, 0.01] });
}

registerTune('Voiture · Commun · Haute vitesse', STEERING, {
	turnFast: [1, 3.5, 0.01],
	turnFastAt: [27, 80, 0.5],
	progressiveFast: [-0.9, 0.9, 0.01],
	latMargin: [0, 1, 0.01],
	slideKeep: [0, 1, 0.01],
});
registerTune('Voiture · Commun · Glisse intelligente', STEERING, {
	smartSteer: [0.5, 1, 0.01],
	smartFrom: [5, 60, 0.5],
	smartTo: [6, 80, 0.5],
});
registerTune('Voiture · Commun · Rattrapage (sens de la route)', ASSIST, {
	look: [0, 30, 0.5],
	lookTime: [0, 1.5, 0.05],
	giveUp: [0.5, 3, 0.05],
	memory: [0.1, 5, 0.1],
	road: [0, 3, 0.05],
	pairShare: [0.1, 1, 0.01],
	hold: [0.5, 10, 0.1],
});

registerTune('Voiture · Commun · Braquage', STEERING, {
	lock: [0.3, 0.9, 0.01],
	turnLow: [0.8, 2.5, 0.01],
	turnHigh: [0.8, 2.5, 0.01],
	turnFrom: [3, 30, 0.5],
	turnTo: [5, 50, 0.5],
	progressive: [0, 0.95, 0.01],
	yawW: [8, 50, 0.5],
	latGrip: [0.8, 3, 0.01],
});
registerTune('Voiture · Commun · Rebond sur les murs', WALL, {
	restitution: [0, 1, 0.01],
	bounceMin: [0, 2, 0.05],
	bounceMax: [0.5, 6, 0.1],
	friction: [0, 1, 0.01],
	scrape: [0, 6, 0.1],
	deflect: [0, 1, 0.01],
	exitMax: [0, 0.3, 0.005],
	alignRate: [1, 30, 0.5],
	alignSpeed: [0.5, 8, 0.1],
});
registerTune('Voiture · Commun · Roulis et tangage', SUSPENSION, {
	pitchGain: [0, 2, 0.01],
	rollGain: [0, 1, 0.01],
	rollMaxG: [0.5, 4, 0.05],
});
