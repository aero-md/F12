// Conduite de bout en bout sur une route de col analytique (épingles, S, dénivelé, dévers, murs),
// avec un pilote automatique simple : la voiture et la caméra restent sages à toute vitesse.
import { describe, expect, test } from 'bun:test';
import { PerspectiveCamera, Vector3 } from 'three';
import { createCar, createChaseCamera } from '../../src/car';
import type { CarInput, RoadFrame, World } from '../../src/core/types';
import { newGround, newRoadFrame, newRoadProjection } from '../../src/core/util';

const STEP = 0.5;
const WIDTH = 5.5;

/** Courbure le long de la route : lignes droites, S, épingles de 9 m. */
function curvature(s: number): number {
	const c = s % 1400;
	if (c < 120) return 0;
	if (c < 220) return 1 / 60;
	if (c < 320) return -1 / 45;
	if (c < 360) return 0;
	if (c < 360 + Math.PI * 9) return 1 / 9; // épingle à droite
	if (c < 460) return 0;
	if (c < 460 + Math.PI * 9) return -1 / 9; // épingle à gauche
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

/** Altitude : longues pentes à 8 %, bosses courtes ; dévers dans les courbes. */
const elevation = (s: number) => 0.08 * 60 * Math.sin(s / 60) + 0.6 * Math.sin(s / 13) * (Math.sin(s / 200) > 0.6 ? 1 : 0);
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
		return best * STEP;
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

function autopilot(world: World, target: number) {
	const a = newRoadFrame();
	const b = newRoadFrame();
	const c = newRoadFrame();
	const inp: CarInput = { throttle: 0, brake: 0, steer: 0, handbrake: false };
	return (car: ReturnType<typeof createCar>) => {
		const s = car.state;
		const p = s.road ?? world.project(s.position);
		world.sample(p.s + 4 + Math.abs(s.speed) * 0.5, a);
		const tx = a.position.x + (a.right.x * a.width) / 4 - s.position.x;
		const tz = a.position.z + (a.right.z * a.width) / 4 - s.position.z;
		const lat = (tx * -s.forward.z + tz * s.forward.x) / Math.hypot(tx, tz);
		// Vitesse limite : courbure à venir et distance de freinage (6 m/s²).
		let vmax = target;
		for (let d = 0; d < 160; d += 4) {
			world.sample(p.s + d, b);
			world.sample(p.s + d + 4, c);
			const k = Math.acos(Math.min(1, b.tangent.x * c.tangent.x + b.tangent.z * c.tangent.z)) / 4;
			const vc = Math.sqrt((0.8 * 9.81) / Math.max(k, 1e-4));
			vmax = Math.min(vmax, Math.sqrt(vc * vc + 2 * 6 * Math.max(0, d - 6)));
		}
		inp.throttle = s.speed < vmax ? 1 : 0;
		inp.brake = s.speed > vmax + 1.5 ? 1 : 0;
		inp.steer = Math.max(-1, Math.min(1, lat * 3));
		return inp;
	};
}

describe('route de col', () => {
	for (const target of [12, 22, 40]) {
		test(`pilote auto à ${Math.round(target * 3.6)} km/h max : stable, dans les murs, caméra au-dessus du sol`, () => {
			const world = windingWorld();
			const car = createCar();
			const camera = new PerspectiveCamera(60, 16 / 9, 0.1, 3000);
			const chase = createChaseCamera(camera);
			const sp = world.spawn();
			car.reset(sp.position, sp.heading);
			chase.snap(car, world);
			const drive = autopilot(world, target);
			const dt = 1 / 60;
			let maxRoll = 0;
			let maxPitch = 0;
			let minCam = Infinity;
			let maxCamDist = 0;
			let minCamDist = Infinity;
			let impacts = 0;
			let maxImpact = 0;
			const g = newGround();
			const camPos = new Vector3();
			for (let i = 0; i < 60 * 120; i++) {
				car.update(dt, drive(car), world);
				chase.update(dt, car, world);
				const o = car.object.rotation;
				if (process.env.CAR_DEBUG && Math.abs(o.z) > 0.12 && maxRoll <= 0.12) {
					const r = car.state.road!;
					console.log(`ROLL t=${(i / 60).toFixed(2)} roll=${o.z.toFixed(2)} s=${r.s.toFixed(1)} lat=${r.lateral.toFixed(2)} v=${car.state.speed.toFixed(1)}`);
				}
				maxRoll = Math.max(maxRoll, Math.abs(o.z));
				maxPitch = Math.max(maxPitch, Math.abs(o.x));
				camPos.copy(camera.position);
				minCam = Math.min(minCam, camPos.y - world.groundAt(camPos.x, camPos.z, g).height);
				const d = camPos.distanceTo(car.state.position);
				maxCamDist = Math.max(maxCamDist, d);
				minCamDist = Math.min(minCamDist, d);
				if (car.state.impact > 0) {
					if (process.env.CAR_DEBUG && car.state.impact > 5 && impacts < 4) {
						const r = car.state.road!;
						console.log(
							`t=${(i / 60).toFixed(2)} impact=${car.state.impact.toFixed(1)} s=${r.s.toFixed(1)} lat=${r.lateral.toFixed(2)} v=${car.state.speed.toFixed(1)} vy=${car.state.velocity.y.toFixed(1)} y=${car.state.position.y.toFixed(2)} ground=${world.groundAt(car.state.position.x, car.state.position.z, g).height.toFixed(2)} elev(s)=${r.frame.position.y.toFixed(2)} pitch=${car.object.rotation.x.toFixed(2)}`,
						);
					}
					impacts++;
					maxImpact = Math.max(maxImpact, car.state.impact);
				}
				if (!Number.isFinite(camPos.x + car.state.position.x + car.state.position.y)) throw new Error(`NaN à ${i}`);
			}
			const s = car.state.road!.s;
			console.log(
				`cible ${Math.round(target * 3.6)} km/h : ${Math.round(s)} m en 2 min, roulis max ${(maxRoll * 57.3).toFixed(1)}°, tangage max ${(maxPitch * 57.3).toFixed(1)}°, chocs ${impacts} (max ${maxImpact.toFixed(1)} m/s), caméra ${minCamDist.toFixed(1)}–${maxCamDist.toFixed(1)} m, garde ${minCam.toFixed(2)} m`,
			);
			// Le pilote ralentit pour les épingles : on vérifie qu'il avance, pas qu'il gagne.
			expect(s).toBeGreaterThan(Math.min(target * 120 * 0.45, 1800));
			expect(maxRoll).toBeLessThan(0.12);
			expect(minCam).toBeGreaterThan(0.4);
			expect(maxCamDist).toBeLessThan(9);
			expect(minCamDist).toBeGreaterThan(3.5);
			expect(Math.abs(car.state.road!.lateral)).toBeLessThan(WIDTH / 2 + 1.2);
			car.dispose();
		});
	}
});
