// CarState.wheels : point de contact, glisse par pneu, contact et revêtement, pour les traces de
// pneus et la fumée. Glisse ~0 au grip, 0,5-1 à l'arrière en drift, rien en l'air.
import { describe, expect, test } from 'bun:test';
import { Vector3 } from 'three';
import { createCar } from '../../src/car';
import { CAR_MODEL_IDS } from '../../src/core/cars';
import { profileOf } from '../../src/car/profiles';
import { DT, input, openWorld, run, spawn, toSpeed } from './helpers';

/** Seuil des traces côté cockpit/nuit (types.ts) : au-dessus, le pneu marque la route. */
const MARKS = 0.35;

describe('roues : glisse par pneu', () => {
	for (const id of CAR_MODEL_IDS) {
		const p = profileOf(id);
		test(`${id} : ~0 en ligne droite et en virage au grip, 0,5-1 à l'arrière en drift`, () => {
			const world = openWorld();
			const { car } = spawn(p, world);
			toSpeed(car, world, 90 / 3.6);
			run(car, world, 1, input(0.4));
			for (const s of car.wheelSlip) expect(s).toBeLessThan(0.05);
			// Virage à pleine butée, vitesse tenue : pas de traces.
			toSpeed(car, world, 50 / 3.6);
			let corner = 0;
			run(car, world, 3, () => input(car.speed < 50 / 3.6 ? 0.8 : 0, 0, 1), () => (corner = Math.max(corner, ...car.wheelSlip)));
			expect(corner).toBeLessThan(MARKS);
			// Drift au frein à main : l'arrière marque franchement, plus que l'avant.
			const w2 = openWorld();
			const { car: c2 } = spawn(p, w2);
			toSpeed(c2, w2, 80 / 3.6);
			run(c2, w2, 0.6, input(0, 0, 1, true));
			const [fl, fr, rl, rr] = c2.wheelSlip;
			expect(Math.min(rl, rr)).toBeGreaterThan(0.5);
			expect(Math.max(rl, rr)).toBeLessThanOrEqual(1);
			expect(Math.max(fl, fr)).toBeLessThan(Math.min(rl, rr));
			// Freinage d'urgence en ligne droite : l'ABS ne bloque pas, pas de traces.
			const w3 = openWorld();
			const { car: c3 } = spawn(p, w3);
			toSpeed(c3, w3, 100 / 3.6);
			let brake = 0;
			run(c3, w3, 2, input(0, 1), () => (brake = Math.max(brake, ...c3.wheelSlip)));
			expect(brake).toBeLessThan(MARKS);
		});
	}

	test('BMW : départ arraché, les roues arrière patinent (les avant non)', () => {
		const world = openWorld();
		const { car } = spawn(profileOf('bmw'), world);
		let rear = 0;
		let front = 0;
		run(car, world, 2, input(1), () => {
			rear = Math.max(rear, car.wheelSlip[2], car.wheelSlip[3]);
			front = Math.max(front, car.wheelSlip[0], car.wheelSlip[1]);
		});
		expect(rear).toBeGreaterThan(MARKS);
		expect(front).toBeLessThan(0.05);
	});
});

describe('roues : état exposé par la voiture', () => {
	test('contact sous chaque roue, ordre AVG AVD ARG ARD, objets stables, revêtement', () => {
		const world = openWorld('gravel');
		const car = createCar();
		car.setModel('porsche');
		const sp = world.spawn();
		car.reset(sp.position, sp.heading);
		const wheels = car.state.wheels;
		const first = wheels.map((w) => w.contact);
		for (let i = 0; i < 30; i++) car.update(DT, input(0.5), world);
		// Mêmes objets d'une frame à l'autre (zéro allocation).
		expect(car.state.wheels).toBe(wheels);
		wheels.forEach((w, i) => expect(w.contact).toBe(first[i]));
		const p = profileOf('porsche').chassis;
		const fwd = car.state.forward;
		const right = new Vector3(-fwd.z, 0, fwd.x).normalize();
		const rel = new Vector3();
		for (let i = 0; i < 4; i++) {
			const w = wheels[i];
			rel.subVectors(w.contact, car.state.position);
			// Gauche/droite et avant/arrière dans l'ordre du contrat.
			expect(Math.sign(rel.dot(right))).toBe(i % 2 === 0 ? -1 : 1);
			expect(Math.sign(rel.x * fwd.x + rel.z * fwd.z)).toBe(i < 2 ? 1 : -1);
			expect(Math.hypot(rel.x, rel.z)).toBeCloseTo(Math.hypot(p.halfTrack, p.wheelbase / 2), 1);
			// Au sol (monde plat en y = 0).
			expect(Math.abs(w.contact.y)).toBeLessThan(0.01);
			expect(w.grounded).toBe(true);
			expect(w.surface).toBe('gravel');
		}
		car.dispose();
	});

	test('en l’air : pas de contact, pas de glisse, contact projeté sur le sol', () => {
		const ramp = (_x: number, z: number) => {
			const d = -z - 120;
			return d > 0 && d < 20 ? 1.4 * Math.sin((d / 20) * Math.PI) : 0;
		};
		const world = openWorld('asphalt', ramp);
		const { car } = spawn(profileOf('bmw'), world);
		let seen = false;
		const c = new Vector3();
		run(car, world, 15, input(1, 0, 0), () => {
			if (!car.airborne) return;
			seen = true;
			for (let i = 0; i < 4; i++) {
				expect(car.contact[i]).toBe(false);
				expect(car.wheelSlip[i]).toBe(0);
				car.wheelContact(i, c);
				expect(c.y).toBeCloseTo(ramp(c.x, c.z), 0);
			}
		});
		expect(seen).toBe(true);
	});
});
