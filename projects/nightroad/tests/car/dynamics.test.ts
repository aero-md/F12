import { describe, expect, test } from 'bun:test';
import { Vector3 } from 'three';
import { CarPhysics, steerLimit } from '../../src/car/dynamics';
import { BMW, CIVIC, PORSCHE, PROFILES } from '../../src/car/profiles';
import { DT, input, openWorld, run, spawn, toSpeed } from './helpers';

const ALL = Object.values(PROFILES);
/** Cibles 0-100 (s) et pointe (km/h) : fourchettes autour des valeurs réelles, version arcade. */
const PERF = {
	civic: { t100: [6, 7.5], vmax: [220, 250] },
	bmw: { t100: [4.8, 6], vmax: [245, 262] },
	porsche: { t100: [3.9, 5.2], vmax: [270, 300] },
} as const;

describe('ligne droite', () => {
	for (const p of ALL) {
		test(`${p.id} : 0-100 et vitesse de pointe sur le plat`, () => {
			const world = openWorld();
			const { car } = spawn(p, world);
			let t100 = -1;
			run(car, world, 90, input(1), (t) => {
				if (t100 < 0 && car.speed * 3.6 >= 100) t100 = t + DT;
			});
			const vmax = car.speed * 3.6;
			console.log(`${p.id} : 0-100 ${t100.toFixed(2)} s, pointe ${vmax.toFixed(0)} km/h à ${car.engine.rpm.toFixed(0)} tr/min en ${car.trans.gear}e`);
			const perf = PERF[p.id];
			expect(t100).toBeGreaterThan(perf.t100[0]);
			expect(t100).toBeLessThan(perf.t100[1]);
			expect(vmax).toBeGreaterThan(perf.vmax[0]);
			expect(vmax).toBeLessThan(perf.vmax[1]);
			expect(car.engine.rpm).toBeLessThan(p.power.redline);
		});
	}

	test('au repos : posée, immobile, ne dérive pas', () => {
		const { car, world } = spawn();
		const x = car.px;
		const z = car.pz;
		run(car, world, 3, input());
		expect(Math.abs(car.py)).toBeLessThan(0.01);
		expect(Math.hypot(car.px - x, car.pz - z)).toBeLessThan(0.01);
		expect(car.trans.gear).toBe(1);
	});

	for (const p of ALL) {
		test(`${p.id} : ABS, 100 → 0 km/h en ligne droite vers 1 g, roues jamais bloquées`, () => {
			const world = openWorld();
			const { car } = spawn(p, world);
			toSpeed(car, world, 100 / 3.6);
			const x = car.px;
			const z = car.pz;
			let n = 0;
			let pitch = 0;
			while (car.speed > 0 && n++ < 600) {
				car.update(DT, input(0, 1), world);
				pitch = Math.max(pitch, Math.abs(car.pitch));
			}
			const d = Math.hypot(car.px - x, car.pz - z);
			const g = (100 / 3.6) ** 2 / (2 * d) / 9.81;
			expect(g).toBeGreaterThan(0.9);
			expect(g).toBeLessThan(1.2);
			// Plongée au freinage : environ la moitié de l'ancienne (≈ 2,2°).
			expect(pitch * 57.3).toBeLessThan(1.8);
		});
	}

	test('marche arrière : frein maintenu à l’arrêt, recule, revient en D', () => {
		const { car, world } = spawn();
		run(car, world, 1, input(0, 1));
		expect(car.trans.gear).toBe(-1);
		run(car, world, 4, input(0, 1));
		expect(car.speed).toBeLessThan(-3);
		expect(car.speed).toBeGreaterThan(-10);
		run(car, world, 3, input(1, 0));
		expect(car.trans.gear).toBe(1);
		expect(car.speed).toBeGreaterThan(0);
	});

	test('changement de voiture en roulant : pas d’à-coup, rapport dans les bornes', () => {
		const world = openWorld();
		const { car } = spawn(BMW, world);
		run(car, world, 12, input(1));
		run(car, world, 12, input(0.3));
		expect(car.trans.gear).toBe(6);
		const v = car.speed;
		const y = car.py;
		car.setProfile(CIVIC);
		expect(car.trans.gear).toBeLessThanOrEqual(5);
		let maxDv = 0;
		let prev = car.speed;
		run(car, world, 1, input(1), () => {
			maxDv = Math.max(maxDv, Math.abs(car.speed - prev));
			prev = car.speed;
		});
		expect(maxDv).toBeLessThan(0.5);
		expect(Math.abs(car.speed - v)).toBeLessThan(8);
		expect(Math.abs(car.py - y)).toBeLessThan(0.05);
		car.setProfile(PORSCHE);
		run(car, world, 1, input(1));
		expect(Number.isFinite(car.px + car.speed)).toBe(true);
	});
});

describe('relief', () => {
	test('pente : on ralentit en montée, la caisse suit l’assiette', () => {
		const world = openWorld('asphalt', (_x, z) => -z * 0.12);
		const { car } = spawn(CIVIC, world);
		run(car, world, 2, input());
		expect(car.pitch).toBeGreaterThan(0.1);
		expect(car.pitch).toBeLessThan(0.14);
		expect(car.speed).toBeGreaterThan(-0.05);
		run(car, world, 12, input(1));
		expect(car.speed).toBeGreaterThan(15);
		expect(car.py).toBeGreaterThan(5);
	});

	test('bosse franchie vite : petit décollage, réception sans rebond fou', () => {
		const bump = (_x: number, z: number) => {
			const d = -z - 200;
			return d > 0 && d < 30 ? 1.6 * Math.sin((d / 30) * Math.PI) : 0;
		};
		for (const p of ALL) {
			const world = openWorld('asphalt', bump);
			const { car } = spawn(p, world);
			let air = false;
			let maxRoll = 0;
			let minClear = Infinity;
			run(car, world, 20, input(1), () => {
				air ||= car.airborne;
				maxRoll = Math.max(maxRoll, Math.abs(car.roll));
				minClear = Math.min(minClear, car.py - bump(car.px, car.pz));
			});
			expect(air).toBe(true);
			expect(maxRoll).toBeLessThan(0.05);
			expect(minClear).toBeGreaterThan(-0.2);
		}
	});
});

describe('murs', () => {
	for (const p of ALL) {
		test(`${p.id} : on glisse le long du mur, gabarit propre à la voiture`, () => {
			const { car, world } = spawn(p);
			run(car, world, 5, input(1));
			const v0 = car.speed;
			let impact = 0;
			let maxEdge = 0;
			run(car, world, 3, input(0.5, 0, 1), () => {
				impact = Math.max(impact, car.impact);
				// Coin le plus à droite de la caisse (le mur droit du stub est à 4,5 m).
				const sy = Math.sin(car.yaw);
				const cy = Math.cos(car.yaw);
				for (const [lx, lz] of [
					[p.chassis.halfWidth, -p.chassis.front],
					[p.chassis.halfWidth, p.chassis.rear],
				]) {
					const ox = cy * lx + sy * lz;
					maxEdge = Math.max(maxEdge, car.road.lateral + ox);
				}
			});
			expect(impact).toBeGreaterThan(1);
			expect(car.speed).toBeLessThan(v0);
			expect(maxEdge).toBeLessThan(4.5 + 0.15);
		});
	}

	test('grand dt : sous-pas, pas d’explosion ; sol absent : pas de NaN', () => {
		const { car, world } = spawn(PORSCHE);
		run(car, world, 10, input(1, 0, 0.3));
		for (let i = 0; i < 60; i++) car.update(1 / 20, input(1, 0, 0.3), world);
		expect(Number.isFinite(car.px + car.py + car.pz)).toBe(true);
		const c2 = new CarPhysics(BMW);
		c2.reset(new Vector3(0, 0, 0), new Vector3(0, 0, -1));
		c2.update(DT, input(1), openWorld('asphalt', () => Number.NaN));
		run(c2, openWorld(), 1, input(1));
		expect(Number.isFinite(c2.px + c2.py + c2.pz)).toBe(true);
	});
});

test('braquage : baisse peu avec la vitesse', () => {
	expect(steerLimit(0)).toBeCloseTo(0.6, 5);
	expect(steerLimit(30)).toBeGreaterThan(0.1);
	expect(steerLimit(60)).toBeGreaterThan(0.06);
	expect(steerLimit(10)).toBeGreaterThan(steerLimit(20));
});
