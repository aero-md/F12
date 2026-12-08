// Panneau `?tune` : les objets réglés en place sont bien ceux que la physique relit à chaque pas, et
// chaque voiture a les siens.
import { describe, expect, test } from 'bun:test';
import { STEERING, SUSPENSION, WALL, maxYawRate } from '../../src/car/dynamics';
import { torqueAt } from '../../src/car/drivetrain';
import { BMW, CIVIC, PORSCHE, PROFILES } from '../../src/car/profiles';
import { KEYBOARD_STEER } from '../../src/ui/steering';
import { input, openWorld, run, spawn, toSpeed } from './helpers';

/** Rayon de la trajectoire à pleine butée, vitesse tenue. */
function radius(kmh: number) {
	const world = openWorld();
	const { car } = spawn(CIVIC, world);
	const v = kmh / 3.6;
	toSpeed(car, world, v);
	let turn = 0;
	run(car, world, 3, () => input(car.speed < v ? 0.8 : 0, 0, 1), () => (turn = car.turn));
	return car.speed / turn;
}

/** Modifie un champ le temps d'un essai, puis le remet. */
function withValue<T extends object, K extends keyof T>(obj: T, key: K, value: T[K], fn: () => void) {
	const old = obj[key];
	obj[key] = value;
	try {
		fn();
	} finally {
		obj[key] = old;
	}
}

describe('réglages en direct', () => {
	test('les objets réglables ne sont pas gelés', () => {
		for (const o of [STEERING, WALL, SUSPENSION, KEYBOARD_STEER]) expect(Object.isFrozen(o)).toBe(false);
		for (const p of Object.values(PROFILES)) for (const o of [p.handling, p.drift, p.power, p.chassis]) expect(Object.isFrozen(o)).toBe(false);
	});

	test('chaque voiture a ses propres objets', () => {
		const objs = Object.values(PROFILES).flatMap((p) => [p.handling, p.drift, p.power, p.chassis]);
		expect(new Set(objs).size).toBe(objs.length);
		withValue(CIVIC.drift, 'assist', 7, () => {
			expect(BMW.drift.assist).not.toBe(7);
			expect(PORSCHE.drift.assist).not.toBe(7);
		});
	});

	test('un curseur change la conduite tout de suite (grip, braquage, couple)', () => {
		const base = radius(60);
		withValue(CIVIC.handling, 'grip', 0.6, () => expect(radius(60)).toBeGreaterThan(base * 1.3));
		withValue(STEERING, 'turnLow', 1.0, () => withValue(STEERING, 'turnHigh', 1.0, () => expect(radius(60)).toBeGreaterThan(base * 1.2)));
		expect(radius(60)).toBeCloseTo(base, 1);
		const low = maxYawRate(2, 1);
		withValue(STEERING, 'lock', 0.4, () => expect(maxYawRate(2, 1)).toBeLessThan(low));
		const t = torqueAt(BMW.power, 5000);
		withValue(BMW.power, 'torqueScale', 1.5, () => expect(torqueAt(BMW.power, 5000)).toBeCloseTo(t * 1.5, 6));
	});
});
