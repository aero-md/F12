// Outils communs aux tests de la voiture : mondes de test, conduite scriptée.
import { Vector3 } from 'three';
import { wheelRpm } from '../../src/car/drivetrain';
import { createWorld } from '../../src/core/stubs';
import type { CarInput, Ground, RoadFrame, World } from '../../src/core/types';
import { newGround, newRoadFrame, newRoadProjection } from '../../src/core/util';
import { CarPhysics } from '../../src/car/dynamics';
import { CIVIC, type CarProfile } from '../../src/car/profiles';

export const DT = 1 / 60;
export const input = (throttle = 0, brake = 0, steer = 0, handbrake = false): CarInput => ({ throttle, brake, steer, handbrake });
export const deg = (r: number) => (r * 180) / Math.PI;

/** Route droite du stub, avec ses murs à ± 4,5 m. */
export const stubWorld = () => createWorld({ seed: 1, quality: 'low' });

/** Monde plat sans murs, d'un seul revêtement, relief optionnel. */
export function openWorld(surface: Ground['surface'] = 'asphalt', height = (_x: number, _z: number) => 0): World {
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

/**
 * Route circulaire à droite de rayon `radius`, plate, sans murs : départ à l'origine cap -Z, centre en
 * (radius, 0, 0). `lateral` > 0 vers l'intérieur (la droite de la route).
 */
export function circleWorld(radius: number): World {
	const base = createWorld({ seed: 1, quality: 'low' });
	const frame = (s: number, out: RoadFrame) => {
		const t = s / radius;
		out.s = s;
		out.position.set(radius - radius * Math.cos(t), 0, -radius * Math.sin(t));
		out.tangent.set(Math.sin(t), 0, -Math.cos(t));
		out.up.set(0, 1, 0);
		out.right.set(Math.cos(t), 0, Math.sin(t));
		out.width = 6;
		return out;
	};
	return {
		...base,
		sample: (s, out = newRoadFrame()) => frame(s, out),
		project(p, hint, out = newRoadProjection()) {
			let t = Math.atan2(-p.z, radius - p.x);
			if (hint !== undefined) {
				const h = hint / radius;
				t += Math.round((h - t) / (2 * Math.PI)) * 2 * Math.PI;
			}
			frame(Math.max(0, t) * radius, out.frame);
			out.s = out.frame.s;
			out.lateral = radius - Math.hypot(p.x - radius, p.z);
			out.wallLeft = -Infinity;
			out.wallRight = Infinity;
			return out;
		},
		groundAt(_x, _z, out = newGround()) {
			out.height = 0;
			out.normal.set(0, 1, 0);
			out.surface = 'asphalt';
			return out;
		},
		spawn: () => ({ position: new Vector3(0, 0, 0), heading: new Vector3(0, 0, -1) }),
	};
}

export function spawn(profile: CarProfile = CIVIC, world: World = stubWorld()) {
	const car = new CarPhysics(profile);
	const sp = world.spawn();
	car.reset(sp.position, sp.heading);
	car.update(0, input(), world);
	return { car, world };
}

export function run(car: CarPhysics, world: World, seconds: number, inp: CarInput | ((t: number) => CarInput), each?: (t: number) => void) {
	const n = Math.round(seconds / DT);
	for (let i = 0; i < n; i++) {
		const t = i * DT;
		car.update(DT, typeof inp === 'function' ? inp(t) : inp, world);
		each?.(t);
	}
}

/** Amène la voiture à `v` m/s en ligne droite, puis stabilise. */
export function toSpeed(car: CarPhysics, world: World, v: number) {
	let n = 0;
	while (car.speed < v && n++ < 6000) car.update(DT, input(1), world);
	while (car.speed > v + 0.3 && n++ < 9000) car.update(DT, input(0, 0.3), world);
	for (let i = 0; i < 30; i++) car.update(DT, input(car.speed < v ? 0.5 : 0), world);
}

/** Met la voiture à `kmh` dans l'axe de son cap, sur le rapport qui convient (sans élan à prendre). */
export function setSpeed(car: CarPhysics, kmh: number) {
	const v = kmh / 3.6;
	car.vx = -Math.sin(car.yaw) * v;
	car.vz = -Math.cos(car.yaw) * v;
	car.speed = v;
	const p = car.profile.power;
	let g = 1;
	while (g < p.ratios.length && wheelRpm(p, v, g) > 0.75 * p.redline) g++;
	car.trans.gear = g;
}

/** Dérive de la caisse : angle entre le cap et la vitesse (rad, signé). */
export const beta = (c: CarPhysics) => Math.atan2(c.lateral, Math.max(c.speed, 0.1));

/**
 * Lance la voiture sur la route droite du stub (murs à x = ±4,5 m) depuis l'axe, à `kmh`, cap tourné
 * de `angle` degrés vers le mur droit, sur le rapport qui convient.
 */
export function launch(profile: CarProfile, kmh: number, angle: number) {
	const world = stubWorld();
	const car = new CarPhysics(profile);
	const a = (angle * Math.PI) / 180;
	car.reset(new Vector3(0, 0, -50), new Vector3(Math.sin(a), 0, -Math.cos(a)));
	car.update(0, input(), world);
	const v = kmh / 3.6;
	car.vx = Math.sin(a) * v;
	car.vz = -Math.cos(a) * v;
	car.speed = v;
	let g = 1;
	while (g < profile.specs.gearCount && wheelRpm(profile.power, v, g) > 0.75 * profile.power.redline) g++;
	car.trans.gear = g;
	return { car, world };
}
