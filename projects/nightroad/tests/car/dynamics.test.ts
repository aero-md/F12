import { describe, expect, test } from 'bun:test';
import { Vector3 } from 'three';
import { createWorld } from '../../src/core/stubs';
import type { CarInput, Ground, World } from '../../src/core/types';
import { newGround } from '../../src/core/util';
import { CarPhysics, steerLimit } from '../../src/car/dynamics';

const DT = 1 / 60;
const input = (throttle = 0, brake = 0, steer = 0, handbrake = false): CarInput => ({ throttle, brake, steer, handbrake });

function spawn(world: World = createWorld({ seed: 1, quality: 'low' })) {
	const car = new CarPhysics();
	const sp = world.spawn();
	car.reset(sp.position, sp.heading);
	car.update(0, input(), world);
	return { car, world };
}

function run(car: CarPhysics, world: World, seconds: number, inp: CarInput, dt = DT, each?: () => void) {
	const n = Math.round(seconds / dt);
	for (let i = 0; i < n; i++) {
		car.update(dt, inp, world);
		each?.();
	}
}

/** Monde plat sans murs, tout en asphalte (ou autre revêtement). */
function openWorld(surface: Ground['surface'] = 'asphalt', height = (_x: number, _z: number) => 0): World {
	const base = createWorld({ seed: 1, quality: 'low' });
	return {
		...base,
		project(p, hint, out) {
			const r = base.project(p, hint, out);
			r.wallLeft = -Infinity;
			r.wallRight = Infinity;
			return r;
		},
		groundAt(x, z, out = newGround()) {
			out.height = height(x, z);
			out.normal.set(0, 1, 0);
			out.surface = surface;
			return out;
		},
	};
}

describe('ligne droite', () => {
	test('au repos : posée, immobile, ne dérive pas', () => {
		const { car, world } = spawn();
		const x = car.px;
		const z = car.pz;
		run(car, world, 3, input());
		expect(Math.abs(car.py)).toBeLessThan(0.01);
		expect(Math.hypot(car.px - x, car.pz - z)).toBeLessThan(0.01);
		expect(car.trans.gear).toBe(1);
		expect(car.airborne).toBe(false);
	});

	test('0–100 km/h en 6 à 10 s, vitesse de pointe vers 200 km/h', () => {
		const world = openWorld();
		const { car } = spawn(world);
		let t100 = -1;
		let t = 0;
		run(car, world, 70, input(1), DT, () => {
			t += DT;
			if (t100 < 0 && car.speed * 3.6 >= 100) t100 = t;
		});
		const vmax = car.speed * 3.6;
		console.log(`0-100 : ${t100.toFixed(2)} s, pointe ${vmax.toFixed(1)} km/h, ${car.engine.rpm.toFixed(0)} tr/min en ${car.trans.gear}e`);
		expect(t100).toBeGreaterThan(6);
		expect(t100).toBeLessThan(10);
		expect(vmax).toBeGreaterThan(190);
		expect(vmax).toBeLessThan(212);
		expect(car.trans.gear).toBe(4);
	});

	test('freinage 100 → 0 km/h en moins de 50 m', () => {
		const world = openWorld();
		const { car } = spawn(world);
		run(car, world, 30, input(1), DT);
		while (car.speed * 3.6 > 100) car.update(DT, input(0, 0), world);
		const x = car.px;
		const z = car.pz;
		let n = 0;
		while (car.speed > 0 && n++ < 600) car.update(DT, input(0, 1), world);
		const d = Math.hypot(car.px - x, car.pz - z);
		expect(car.speed).toBeCloseTo(0, 3);
		expect(car.trans.gear).toBe(1);
		expect(d).toBeLessThan(50);
		expect(d).toBeGreaterThan(35);
	});

	test('marche arrière : frein maintenu à l’arrêt, recule, revient en D', () => {
		const { car, world } = spawn();
		run(car, world, 1, input(0, 1));
		expect(car.trans.gear).toBe(-1);
		run(car, world, 4, input(0, 1));
		expect(car.speed).toBeLessThan(-3);
		expect(car.speed).toBeGreaterThan(-10);
		expect(car.throttle).toBe(1);
		run(car, world, 3, input(1, 0));
		expect(car.trans.gear).toBe(1);
		expect(car.speed).toBeGreaterThan(0);
	});
});

describe('virage', () => {
	test('stable à toutes les vitesses, braquage plein et frein à main', () => {
		for (const kmh of [20, 60, 100, 150, 195]) {
			for (const hb of [false, true]) {
				const world = openWorld();
				const { car } = spawn(world);
				run(car, world, 40, input(1), DT, () => {
					if (car.speed * 3.6 > kmh) car.update(DT, input(0, 0.5), world);
				});
				let maxBeta = 0;
				let maxTurn = 0;
				run(car, world, 4, input(0.5, 0, 1, hb), DT, () => {
					if (car.speed > 3) maxBeta = Math.max(maxBeta, Math.abs(Math.atan2(car.lateral, car.speed)));
					maxTurn = Math.max(maxTurn, Math.abs(car.turn));
				});
				expect(Number.isFinite(car.px + car.pz + car.py)).toBe(true);
				expect(maxBeta).toBeLessThan(0.75);
				expect(maxTurn).toBeLessThan(2.6);
				expect(Math.abs(car.roll)).toBeLessThan(0.1);
				expect(car.airborne).toBe(false);
			}
		}
	});

	test('sous-virage : trop vite, le rayon s’élargit ; l’accélération latérale reste sous ~1 g', () => {
		const world = openWorld();
		const { car } = spawn(world);
		run(car, world, 30, input(1), DT, () => {
			if (car.speed > 25) car.update(DT, input(0, 0.3), world);
		});
		let maxLat = 0;
		let maxSlip = 0;
		run(car, world, 2, input(0.6, 0, 1), DT, () => {
			maxLat = Math.max(maxLat, Math.abs(car.speed * car.turn));
			maxSlip = Math.max(maxSlip, car.slip);
		});
		expect(maxLat).toBeLessThan(9.81 * 1.0);
		expect(maxLat).toBeGreaterThan(9.81 * 0.8);
		expect(maxSlip).toBeGreaterThan(0.1);
	});

	test('moins d’adhérence sur l’herbe', () => {
		const lat = (surface: Ground['surface']) => {
			const world = openWorld(surface);
			const { car } = spawn(world);
			run(car, world, 30, input(1), DT, () => {
				if (car.speed > 18) car.update(DT, input(0, 0.4), world);
			});
			let m = 0;
			run(car, world, 2, input(0.4, 0, 1), DT, () => (m = Math.max(m, Math.abs(car.speed * car.turn))));
			return m;
		};
		const a = lat('asphalt');
		const g = lat('gravel');
		const h = lat('grass');
		expect(a).toBeGreaterThan(g);
		expect(g).toBeGreaterThan(h);
	});

	test('braquage limité avec la vitesse', () => {
		expect(steerLimit(0)).toBeCloseTo(0.58, 5);
		expect(steerLimit(30)).toBeLessThan(0.05);
		expect(steerLimit(10)).toBeGreaterThan(steerLimit(20));
	});
});

describe('relief', () => {
	test('pente : on ralentit en montée, la caisse suit l’assiette', () => {
		const world = openWorld('asphalt', (_x, z) => -z * 0.12);
		const { car } = spawn(world);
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
		const world = openWorld('asphalt', bump);
		const { car } = spawn(world);
		let air = false;
		let maxRoll = 0;
		let minClear = Infinity;
		run(car, world, 25, input(1), DT, () => {
			air ||= car.airborne;
			maxRoll = Math.max(maxRoll, Math.abs(car.roll));
			const ground = bump(car.px, car.pz);
			minClear = Math.min(minClear, car.py - ground);
		});
		expect(air).toBe(true);
		expect(maxRoll).toBeLessThan(0.05);
		expect(minClear).toBeGreaterThan(-0.2);
		expect(car.airborne).toBe(false);
	});
});

describe('murs', () => {
	test('on glisse le long du mur, on perd de la vitesse, impact rempli', () => {
		const { car, world } = spawn();
		run(car, world, 6, input(1));
		const v0 = car.speed;
		let impact = 0;
		let maxLat = 0;
		run(car, world, 3, input(0.5, 0, 1), DT, () => {
			impact = Math.max(impact, car.impact);
			maxLat = Math.max(maxLat, car.road.lateral);
		});
		expect(impact).toBeGreaterThan(1);
		expect(car.speed).toBeLessThan(v0);
		// Le gabarit (0,85 m) reste dans les murs (± 4,5 m), à la marge près.
		expect(maxLat).toBeLessThan(4.5 - 0.6);
		expect(Number.isFinite(car.px)).toBe(true);
	});

	test('grand dt : sous-pas, pas d’explosion', () => {
		const { car, world } = spawn();
		run(car, world, 10, input(1, 0, 0.3), 1 / 20);
		expect(Number.isFinite(car.px + car.py + car.pz)).toBe(true);
		expect(Math.abs(car.py)).toBeLessThan(0.2);
	});

	test('zéro NaN après reset sur un sol absent', () => {
		const car = new CarPhysics();
		car.reset(new Vector3(0, 0, 0), new Vector3(0, 0, -1));
		const world = openWorld('asphalt', () => Number.NaN);
		car.update(DT, input(1), world);
		car.update(DT, input(1), openWorld());
		run(car, openWorld(), 1, input(1));
		expect(Number.isFinite(car.px + car.py + car.pz)).toBe(true);
	});
});
