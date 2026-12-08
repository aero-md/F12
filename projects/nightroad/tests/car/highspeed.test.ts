// Haute vitesse (retour joueur : « ça sous-vire, la vitesse est punitive ») : plus d'autorité en butée,
// glisse intelligente quand on demande plus que l'avant ne donne, et un rattrapage qui remet la
// voiture dans le SENS DE LA ROUTE, pas « droite ».
import { describe, expect, test } from 'bun:test';
import { PROFILES, type CarProfile } from '../../src/car/profiles';
import type { CarPhysics } from '../../src/car/dynamics';
import type { World } from '../../src/core/types';
import { DT, beta, circleWorld, deg, input, openWorld, run, setSpeed, spawn } from './helpers';

const ALL = Object.values(PROFILES);

/** Écart (rad, signé) entre le nez et un point de la route `ahead` m devant. */
function aimError(car: CarPhysics, world: World, ahead: number) {
	const a = world.sample(car.road.s + ahead);
	const dx = a.position.x - car.px;
	const dz = a.position.z - car.pz;
	const fx = -Math.sin(car.yaw);
	const fz = -Math.cos(car.yaw);
	return Math.atan2(dx * -fz + dz * fx, dx * fx + dz * fz);
}

/** Écart (rad) entre le nez et la tangente de la route, dans le sens de marche. */
function headingToRoad(car: CarPhysics) {
	const t = car.road.frame.tangent;
	const fx = -Math.sin(car.yaw);
	const fz = -Math.cos(car.yaw);
	return Math.atan2(t.x * -fz + t.z * fx, t.x * fx + t.z * fz);
}

describe('haute vitesse : plus de sous-virage', () => {
	for (const p of ALL) {
		test(`${p.id} : virage de 80 m à 150 km/h, on enroule sans élargir`, () => {
			const world = circleWorld(80);
			const { car } = spawn(p, world);
			setSpeed(car, 150);
			let maxLat = 0;
			let minKmh = Infinity;
			let steer = 0;
			let n = 0;
			run(car, world, 8, () => input(car.speed < 150 / 3.6 ? 0.6 : 0, 0, Math.max(-1, Math.min(1, 4 * aimError(car, world, 12 + car.speed * 0.4)))), () => {
				if (car.road.s < 20) return;
				maxLat = Math.max(maxLat, Math.abs(car.road.lateral));
				minKmh = Math.min(minKmh, car.speed * 3.6);
				steer += Math.abs(car.steer);
				n++;
			});
			console.log(`${p.id} cercle 80 m à 150 km/h : écart max ${maxLat.toFixed(2)} m, vitesse min ${minKmh.toFixed(0)} km/h, braquage moyen ${(steer / n).toFixed(2)}`);
			expect(maxLat).toBeLessThan(2.5);
			expect(minKmh).toBeGreaterThan(140);
		});
	}
});

describe('glisse intelligente', () => {
	for (const p of ALL) {
		test(`${p.id} : pleine butée à 150 km/h → dérive automatique bornée, le virage passe, s'éteint au relâché`, () => {
			const world = openWorld();
			const { car } = spawn(p, world);
			setSpeed(car, 150);
			let maxB = 0;
			let heading = 0;
			let prev = car.yaw;
			run(car, world, 2, input(0.7, 0, 1), () => {
				maxB = Math.max(maxB, Math.abs(beta(car)));
				let d = car.yaw - prev;
				d -= Math.round(d / (2 * Math.PI)) * 2 * Math.PI;
				heading += Math.abs(d);
				prev = car.yaw;
			});
			const kmh = car.speed * 3.6;
			// Le virage passe : un arc de 80 m à 150 km/h fait tourner le cap de ~60° en 2 s.
			expect(deg(heading)).toBeGreaterThan(65);
			// Dérive bornée (~15-30° selon la voiture), sans tuer la vitesse.
			expect(deg(maxB)).toBeGreaterThan(8);
			expect(deg(maxB)).toBeLessThan(deg(p.handling.slideLimit) + 8);
			expect(kmh).toBeGreaterThan(110);
			// Relâché : la glisse s'éteint d'elle-même.
			let t5 = Infinity;
			run(car, world, 2, input(0.3, 0, 0), (t) => {
				if (t5 === Infinity && Math.abs(beta(car)) < (5 * Math.PI) / 180) t5 = t;
			});
			console.log(`${p.id} pleine butée 150 km/h : dérive max ${deg(maxB).toFixed(0)}°, ${deg(heading).toFixed(0)}° de cap en 2 s, ${kmh.toFixed(0)} km/h ; relâché → < 5° en ${t5.toFixed(2)} s`);
			expect(t5).toBeLessThan(1.3);
		});
	}

	test('en ville et sur route (≤ 90 km/h), la pleine butée ne déclenche pas de glisse', () => {
		for (const p of ALL) {
			const world = openWorld();
			const { car } = spawn(p, world);
			setSpeed(car, 85);
			let maxB = 0;
			run(car, world, 3, () => input(car.speed < 85 / 3.6 ? 0.6 : 0, 0, 1), () => (maxB = Math.max(maxB, Math.abs(beta(car)))));
			expect(deg(maxB)).toBeLessThan(3);
		}
	});
});

/** Sortie de drift sur une route courbe : drift lancé au frein à main, puis volant relâché. */
function exitOnCurve(p: CarProfile) {
	const world = circleWorld(120);
	const { car } = spawn(p, world);
	setSpeed(car, 90);
	// Entrée sur la trajectoire, puis frein à main et plein braquage vers l'intérieur.
	run(car, world, 1, () => input(0.5, 0, Math.max(-1, Math.min(1, 4 * aimError(car, world, 15)))));
	let n = 0;
	while (Math.abs(beta(car)) < (20 * Math.PI) / 180 && n++ < 120) car.update(DT, input(0, 0, 1, true), world);
	const startRoad = Math.abs(headingToRoad(car));
	let t8 = Infinity;
	let toRoad = Infinity;
	let toVel = 0;
	// Volant lâché : l'assistance remet dans l'axe puis s'efface (ensuite, sans volant, la voiture
	// irait tout droit et quitterait le virage : c'est le joueur qui reprend).
	run(car, world, 3, input(0.3, 0, 0), (t) => {
		const e = Math.abs(headingToRoad(car));
		if (e < toRoad) {
			toRoad = e;
			toVel = Math.abs(beta(car));
		}
		if (t8 === Infinity && e < (8 * Math.PI) / 180) t8 = t;
	});
	return { startRoad, t8, toRoad, toVel };
}

describe('rattrapage : dans le sens de la route', () => {
	// Personnalités : Civic vite rattrapée, BMW intermédiaire, Porsche plus lente (pendule).
	const LIMIT: Record<string, number> = { civic: 1.5, bmw: 1.8, porsche: 2.5 };
	for (const p of ALL) {
		test(`${p.id} : sortie de drift sur une route courbe, le cap revient sur la tangente de la route`, () => {
			const r = exitOnCurve(p);
			console.log(`${p.id} sortie de drift (R 120 m) : écart à la route ${deg(r.startRoad).toFixed(0)}° → < 8° en ${r.t8.toFixed(2)} s, au plus près ${deg(r.toRoad).toFixed(1)}° (dérive ${deg(r.toVel).toFixed(1)}°)`);
			expect(deg(r.startRoad)).toBeGreaterThan(12);
			// Cap ET vitesse rejoignent l'axe de la route (pas seulement « droit » : la vitesse aussi).
			expect(r.t8).toBeLessThan(LIMIT[p.id]);
			expect(deg(r.toRoad)).toBeLessThan(4);
			expect(deg(r.toVel)).toBeLessThan(3);
		});
	}

	test('demi-tour volontaire (> 100° de la route) : l’assistance n’impose rien', () => {
		const world = openWorld();
		const { car } = spawn(PROFILES.bmw, world);
		setSpeed(car, 60);
		// Plein braquage + frein à main jusqu'à être en travers au-delà de 100°.
		let n = 0;
		while (Math.abs(headingToRoad(car)) < (110 * Math.PI) / 180 && n++ < 600) car.update(DT, input(0.4, 0, 1, n < 60), world);
		const before = Math.abs(headingToRoad(car));
		expect(deg(before)).toBeGreaterThan(100);
		run(car, world, 1, input(0, 0, 0));
		// Pas ramené de force vers l'axe d'origine : l'écart reste grand (le joueur garde la main).
		expect(deg(Math.abs(headingToRoad(car)))).toBeGreaterThan(90);
	});
});
