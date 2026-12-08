// Conduite de bout en bout sur une route de col analytique (épingles de 12 m, S, dénivelé, dévers,
// murs), pour les trois voitures : un pilote automatique, puis un pilote « clavier » (touches
// gauche/droite/gaz/frein avec la rampe de volant du cockpit). Voiture et caméra restent sages.
import { describe, expect, test } from 'bun:test';
import { PerspectiveCamera, Vector3 } from 'three';
import { createCar, createChaseCamera } from '../../src/car';
import { CAR_MODEL_IDS } from '../../src/core/cars';
import type { CarInput, RoadFrame, World } from '../../src/core/types';
import { newGround, newRoadFrame, newRoadProjection } from '../../src/core/util';
import { stepKeyboardSteer, stepPedal } from '../../src/ui/steering';

const STEP = 0.5;
const WIDTH = 5.5;

/** Courbure lissée sur 24 m : raccords progressifs entre droites et courbes, comme une vraie route. */
function curvature(s: number): number {
	let sum = 0;
	for (let k = -12; k <= 12; k++) sum += rawCurvature(s + k);
	return sum / 25;
}

/** Courbure brute le long de la route : lignes droites, S, épingles de 12 m. */
function rawCurvature(s: number): number {
	const c = s % 1400;
	if (c < 120) return 0;
	if (c < 220) return 1 / 60;
	if (c < 320) return -1 / 45;
	if (c < 360) return 0;
	if (c < 360 + Math.PI * 12) return 1 / 12; // épingle à droite
	if (c < 460) return 0;
	if (c < 460 + Math.PI * 12) return -1 / 12; // épingle à gauche
	if (c < 640) return Math.sin(c / 18) / 30;
	if (c < 900) return 0;
	if (c < 1000) return -1 / 120;
	return Math.sin(c / 40) / 70;
}

function buildRoad(length: number) {
	const n = Math.ceil(length / STEP);
	const px = new Float64Array(n);
	const pz = new Float64Array(n);
	const hd = new Float64Array(n);
	let x = 0;
	let z = 0;
	let h = 0;
	for (let i = 0; i < n; i++) {
		px[i] = x;
		pz[i] = z;
		hd[i] = h;
		h -= curvature(i * STEP) * STEP; // + à droite = cap qui diminue (three.js)
		x += -Math.sin(h) * STEP;
		z += -Math.cos(h) * STEP;
	}
	return { n, px, pz, hd };
}

/**
 * Altitude : longues pentes à 8 %, bosses courtes ; dévers dans les courbes. Les bosses s'installent
 * sur ~50 m (un interrupteur net faisait des marches de 40 cm qui catapultaient la voiture).
 */
const bumpWindow = (s: number) => {
	const t = Math.max(0, Math.min(1, (Math.sin(s / 200) - 0.5) / 0.2));
	return t * t * (3 - 2 * t);
};
const elevation = (s: number) => 0.08 * 60 * Math.sin(s / 60) + 0.6 * Math.sin(s / 13) * bumpWindow(s);
const bank = (s: number) => Math.max(-0.06, Math.min(0.06, -curvature(s) * 0.8));

function windingWorld(): World {
	const road = buildRoad(6000);
	const frame = (s: number, out: RoadFrame) => {
		const i = Math.max(0, Math.min(road.n - 2, Math.floor(s / STEP)));
		const t = s / STEP - i;
		const h = road.hd[i];
		out.s = s;
		out.position.set(road.px[i] + (road.px[i + 1] - road.px[i]) * t, elevation(s), road.pz[i] + (road.pz[i + 1] - road.pz[i]) * t);
		out.tangent.set(-Math.sin(h), 0, -Math.cos(h));
		out.right.set(Math.cos(h), 0, -Math.sin(h));
		out.up.set(0, 1, 0);
		out.width = WIDTH;
		return out;
	};
	const nearest = (x: number, z: number, hint?: number) => {
		let lo = 0;
		let hi = road.n - 1;
		if (hint !== undefined) {
			lo = Math.max(0, Math.floor((hint - 40) / STEP));
			hi = Math.min(road.n - 1, Math.ceil((hint + 40) / STEP));
		}
		let best = lo;
		let bd = Infinity;
		for (let i = lo; i <= hi; i++) {
			const d = (road.px[i] - x) ** 2 + (road.pz[i] - z) ** 2;
			if (d < bd) {
				bd = d;
				best = i;
			}
		}
		// Projection sur la tangente du point le plus proche : s continu. Sans elle, s tombe par pas de
		// 0,5 m et le sol devient un escalier (4 cm de marche à 8 %) qui fait flotter la suspension.
		const h = road.hd[best];
		const t = (x - road.px[best]) * -Math.sin(h) + (z - road.pz[best]) * -Math.cos(h);
		return Math.max(0, best * STEP + Math.max(-STEP, Math.min(STEP, t)));
	};
	const tmp = newRoadFrame();
	// La route se recroise parfois en plan : le sol se cherche près de la dernière projection.
	let lastS = 0;
	const world: World = {
		object: undefined as never,
		update() {},
		sample: (s, out = newRoadFrame()) => frame(s, out),
		project(p, hint, out = newRoadProjection()) {
			out.s = nearest(p.x, p.z, hint ?? lastS);
			lastS = out.s;
			frame(out.s, out.frame);
			out.lateral = (p.x - out.frame.position.x) * out.frame.right.x + (p.z - out.frame.position.z) * out.frame.right.z;
			out.wallLeft = -(WIDTH / 2 + 1.2);
			out.wallRight = WIDTH / 2 + 1.2;
			return out;
		},
		groundAt(x, z, out = newGround()) {
			const s = nearest(x, z, lastS);
			frame(s, tmp);
			const lat = (x - tmp.position.x) * tmp.right.x + (z - tmp.position.z) * tmp.right.z;
			out.height = elevation(s) + lat * bank(s);
			out.normal.set(0, 1, 0);
			const a = Math.abs(lat);
			out.surface = a <= WIDTH / 2 ? 'asphalt' : a <= WIDTH / 2 + 0.7 ? 'gravel' : 'grass';
			return out;
		},
		spawn: () => ({ position: new Vector3(WIDTH / 4, elevation(0), -5), heading: new Vector3(0, 0, -1) }),
		setQuality() {},
		dispose() {},
	};
	return world;
}

/** Vitesse visée selon la courbure à venir et une distance de freinage à 7 m/s². */
function speedPlan(world: World, s: number, target: number, latG: number, a: RoadFrame, b: RoadFrame) {
	let vmax = target;
	for (let d = 0; d < 160; d += 4) {
		world.sample(s + d, a);
		world.sample(s + d + 4, b);
		const k = Math.acos(Math.min(1, a.tangent.x * b.tangent.x + a.tangent.z * b.tangent.z)) / 4;
		const vc = Math.sqrt((latG * 9.81) / Math.max(k, 1e-4));
		vmax = Math.min(vmax, Math.sqrt(vc * vc + 2 * 7 * Math.max(0, d - 6)));
	}
	return vmax;
}

/** Erreur de cap vers un point de la voie de droite, un peu devant. */
function aim(world: World, car: Car, a: RoadFrame) {
	const s = car.state;
	const p = s.road ?? world.project(s.position);
	world.sample(p.s + 4 + Math.abs(s.speed) * 0.45, a);
	const tx = a.position.x + (a.right.x * a.width) / 4 - s.position.x;
	const tz = a.position.z + (a.right.z * a.width) / 4 - s.position.z;
	return { s: p.s, lat: (tx * -s.forward.z + tz * s.forward.x) / Math.hypot(tx, tz) };
}

type Car = ReturnType<typeof createCar>;
type Pilot = (car: Car, dt: number) => CarInput;

function autopilot(world: World, target: number): Pilot {
	const a = newRoadFrame();
	const b = newRoadFrame();
	const inp: CarInput = { throttle: 0, brake: 0, steer: 0, handbrake: false };
	return (car) => {
		const { s, lat } = aim(world, car, a);
		const vmax = speedPlan(world, s, target, 1.1, a, b);
		inp.throttle = car.state.speed < vmax ? 1 : 0;
		inp.brake = car.state.speed > vmax + 1.5 ? 1 : 0;
		inp.steer = Math.max(-1, Math.min(1, lat * 3));
		return inp;
	};
}

/** Pilote « clavier » : touches tout-ou-rien, rampes du cockpit (volant et pédales). */
function keyboardPilot(world: World, target: number): Pilot {
	const a = newRoadFrame();
	const b = newRoadFrame();
	const inp: CarInput = { throttle: 0, brake: 0, steer: 0, handbrake: false };
	return (car, dt) => {
		const { s, lat } = aim(world, car, a);
		// Comme un joueur qui tapote : on tient la touche tant que le volant n'a pas atteint le
		// braquage voulu, on relâche (retour au centre) quand il le dépasse.
		const want = Math.max(-1, Math.min(1, lat * 3));
		const key = Math.abs(want) > 0.04 && (Math.sign(want) !== Math.sign(inp.steer) || Math.abs(inp.steer) < Math.abs(want)) ? Math.sign(want) : 0;
		inp.steer = stepKeyboardSteer(inp.steer, key, dt, car.state.speed);
		const vmax = speedPlan(world, s, target, 0.95, a, b);
		inp.throttle = stepPedal(inp.throttle, car.state.speed < vmax - 0.5, dt);
		inp.brake = stepPedal(inp.brake, car.state.speed > vmax + 2, dt);
		return inp;
	};
}

function drive(id: (typeof CAR_MODEL_IDS)[number], pilot: (w: World) => Pilot, seconds: number) {
	const world = windingWorld();
	const car = createCar();
	car.setModel(id);
	const camera = new PerspectiveCamera(60, 16 / 9, 0.1, 3000);
	const chase = createChaseCamera(camera);
	const sp = world.spawn();
	car.reset(sp.position, sp.heading);
	chase.snap(car, world);
	const p = pilot(world);
	const dt = 1 / 60;
	const m = { maxRoll: 0, maxPitch: 0, minCam: Infinity, maxCamDist: 0, minCamDist: Infinity, impacts: 0, maxImpact: 0, maxBeta: 0, s: 0 };
	const g = newGround();
	const camPos = new Vector3();
	for (let i = 0; i < seconds * 60; i++) {
		car.update(dt, p(car, dt), world);
		chase.update(dt, car, world);
		const o = car.object.rotation;
		m.maxRoll = Math.max(m.maxRoll, Math.abs(o.z));
		m.maxPitch = Math.max(m.maxPitch, Math.abs(o.x));
		camPos.copy(camera.position);
		m.minCam = Math.min(m.minCam, camPos.y - world.groundAt(camPos.x, camPos.z, g).height);
		const d = camPos.distanceTo(car.state.position);
		m.maxCamDist = Math.max(m.maxCamDist, d);
		m.minCamDist = Math.min(m.minCamDist, d);
		const v = car.state.velocity;
		if (car.state.speed > 5) m.maxBeta = Math.max(m.maxBeta, Math.abs(Math.atan2(v.x * -car.state.forward.z + v.z * car.state.forward.x, car.state.speed)));
		if (car.state.impact > 0) {
			if (process.env.CAR_DEBUG && car.state.impact > 4 && m.impacts < 6) {
				const r = car.state.road!;
				console.log(`  choc t=${(i / 60).toFixed(1)} s=${r.s.toFixed(0)} (cycle ${(r.s % 1400).toFixed(0)}) κ=${curvature(r.s).toFixed(3)} lat=${r.lateral.toFixed(2)} v=${(car.state.speed * 3.6).toFixed(0)} km/h impact=${car.state.impact.toFixed(1)} steer=${car.state.steerAngle.toFixed(2)}`);
			}
			m.impacts++;
			m.maxImpact = Math.max(m.maxImpact, car.state.impact);
		}
		if (!Number.isFinite(camPos.x + car.state.position.x + car.state.position.y)) throw new Error(`NaN à ${i}`);
	}
	m.s = car.state.road!.s;
	const lateral = Math.abs(car.state.road!.lateral);
	car.dispose();
	return { ...m, lateral };
}

const fmt = (m: ReturnType<typeof drive>) =>
	`${Math.round(m.s)} m, roulis max ${(m.maxRoll * 57.3).toFixed(1)}°, tangage max ${(m.maxPitch * 57.3).toFixed(1)}°, dérive max ${(m.maxBeta * 57.3).toFixed(0)}°, chocs ${m.impacts} (max ${m.maxImpact.toFixed(1)} m/s), caméra ${m.minCamDist.toFixed(1)}–${m.maxCamDist.toFixed(1)} m, garde ${m.minCam.toFixed(2)} m`;

describe('route de col (épingles de 12 m, S)', () => {
	for (const id of CAR_MODEL_IDS) {
		for (const target of [22, 40]) {
			test(`${id}, pilote auto à ${Math.round(target * 3.6)} km/h max : stable, dans les murs, caméra au-dessus du sol`, () => {
				const m = drive(id, (w) => autopilot(w, target), 120);
				console.log(`${id} auto ${Math.round(target * 3.6)} : ${fmt(m)}`);
				expect(m.s).toBeGreaterThan(1800);
				expect(m.maxRoll).toBeLessThan(0.1);
				expect(m.minCam).toBeGreaterThan(0.3);
				expect(m.maxCamDist).toBeLessThan(9);
				expect(m.minCamDist).toBeGreaterThan(3.5);
				expect(m.lateral).toBeLessThan(WIDTH / 2 + 1.2);
			});
		}

		test(`${id}, au clavier : épingles et S sans lutter (pas de mur)`, () => {
			const m = drive(id, (w) => keyboardPilot(w, 25), 120);
			console.log(`${id} clavier : ${fmt(m)}`);
			expect(m.s).toBeGreaterThan(1800);
			expect(m.maxImpact).toBeLessThan(2);
			expect(m.maxBeta).toBeLessThan(0.6);
		});
	}
});