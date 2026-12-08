// Caméra de poursuite : effets de vitesse (FOV, pivot en dérive, secousses), garde au sol, snap.
// La voiture est un mannequin piloté directement (vitesse, cap, dérive, revêtement, chocs).
import { describe, expect, test } from 'bun:test';
import { Object3D, PerspectiveCamera, Vector3 } from 'three';
import {
	CHASE,
	FOV_CAP,
	LIFT_CAP,
	SHAKE_AMP_CAP,
	SHAKE_CAP,
	SPEED_FX,
	createChaseCameraRig,
	driftAmount,
	fovWiden,
	shakeHz,
	shakeLevel,
} from '../../src/car/camera';
import { PROFILES } from '../../src/car/profiles';
import { createWorld } from '../../src/core/stubs';
import type { Car, CarState, Surface, World } from '../../src/core/types';
import { newGround } from '../../src/core/util';

const DT = 1 / 60;
const KMH = 1 / 3.6;
const DEG = Math.PI / 180;
const TOPS = Object.values(PROFILES).map((p) => p.specs.topSpeed);

function dummyCar(topSpeed: number): Car {
	const object = new Object3D();
	const anchor = (x: number, y: number, z: number) => {
		const o = new Object3D();
		o.position.set(x, y, z);
		object.add(o);
		return o;
	};
	const state: CarState = {
		position: object.position,
		quaternion: object.quaternion,
		forward: new Vector3(0, 0, -1),
		velocity: new Vector3(),
		speed: 0,
		rpm: 900,
		gear: 1,
		throttle: 0,
		brake: 0,
		braking: false,
		reversing: false,
		steerAngle: 0,
		slip: 0,
		surface: 'asphalt',
		airborne: false,
		highBeam: false,
		impact: 0,
		road: null,
	};
	return {
		object,
		anchors: {
			headlightL: anchor(-0.6, 0.7, -2.1),
			headlightR: anchor(0.6, 0.7, -2.1),
			taillightL: anchor(-0.6, 0.8, 2.1),
			taillightR: anchor(0.6, 0.8, 2.1),
			cameraTarget: anchor(0, 1, 0),
			bumperCam: anchor(0, 0.75, -2.2),
		},
		state,
		specs: { idleRpm: 900, redlineRpm: 7000, vtecRpm: null, gearCount: 5, topSpeed },
		model: 'civic',
		setModel() {},
		update() {},
		reset() {},
		setHighBeam() {},
		dispose() {},
	};
}

/** Monde plat sans murs (route du stub), relief optionnel. */
function flatWorld(height = (_x: number, _z: number) => 0, surface: Surface = 'asphalt'): World {
	const base = createWorld({ seed: 1, quality: 'low' });
	return {
		...base,
		groundAt(x, z, out = newGround()) {
			out.height = height(x, z);
			out.normal.set(0, 1, 0);
			out.surface = surface;
			return out;
		},
	};
}

interface Drive {
	speed: number;
	/** Cap de la caisse (rad, three.js : 0 = vers -Z). */
	yaw: number;
	/** Angle de dérive : trajectoire = cap + beta. */
	beta: number;
	surface: Surface;
	impact: number;
	slip: number;
}

function rig(top = TOPS[2], opts: { reduced?: boolean; world?: World } = {}) {
	const camera = new PerspectiveCamera(60, 16 / 9, 0.1, 3000);
	const chase = createChaseCameraRig(camera, { reducedMotion: () => !!opts.reduced });
	const car = dummyCar(top);
	const world = opts.world ?? flatWorld();
	const d: Drive = { speed: 0, yaw: 0, beta: 0, surface: 'asphalt', impact: 0, slip: 0 };
	const apply = () => {
		const s = car.state;
		s.forward.set(-Math.sin(d.yaw), 0, -Math.cos(d.yaw));
		const vy = d.yaw + d.beta;
		s.velocity.set(-Math.sin(vy) * d.speed, 0, -Math.cos(vy) * d.speed);
		s.speed = d.speed * Math.cos(d.beta);
		s.surface = d.surface;
		s.impact = d.impact;
		s.slip = d.slip;
		car.object.rotation.set(0, d.yaw, 0);
	};
	const step = () => {
		apply();
		const p = car.state.position;
		p.addScaledVector(car.state.velocity, DT);
		p.y = world.groundAt(p.x, p.z).height;
		car.object.updateMatrixWorld(true);
		chase.update(DT, car, world);
		d.impact = 0;
	};
	const snap = () => {
		apply();
		car.object.updateMatrixWorld(true);
		chase.snap(car, world);
	};
	snap();
	return { camera, chase, car, world, d, step, snap, run: (s: number, each?: () => void) => { for (let i = 0; i < Math.round(s / DT); i++) { step(); each?.(); } } };
}

describe('FOV selon la vitesse', () => {
	test('rien sous 80 km/h, ~+10° à la vitesse de pointe, monotone, plafonné', () => {
		for (const top of TOPS) {
			let prev = -1;
			for (let v = 0; v <= top * 1.4; v += 0.25) {
				const w = fovWiden(v, top, 0);
				expect(w).toBeGreaterThanOrEqual(prev);
				expect(w).toBeLessThanOrEqual(FOV_CAP);
				if (v <= 80 * KMH) expect(w).toBe(0);
				prev = w;
			}
			expect(fovWiden(top, top, 0)).toBeCloseTo(SPEED_FX.widen, 6);
		}
		// Même avec des curseurs poussés à fond, +15° au plus.
		expect(fovWiden(400, 60, 1, { ...SPEED_FX, widen: 15, driftFov: 99 })).toBe(FOV_CAP);
	});

	test('plus large en dérive qu’en ligne droite à vitesse égale, bonus ≤ 3°', () => {
		for (const v of [60 * KMH, 150 * KMH, 230 * KMH]) {
			const straight = fovWiden(v, TOPS[0], 0);
			const sideways = fovWiden(v, TOPS[0], driftAmount(30 * DEG, v));
			expect(sideways).toBeGreaterThan(straight + 2);
			expect(sideways - straight).toBeLessThanOrEqual(3);
		}
		expect(driftAmount(2 * DEG, 30)).toBe(0);
		expect(driftAmount(30 * DEG, 2)).toBe(0);
		expect(driftAmount(Math.PI, 20)).toBe(0); // marche arrière
	});

	test('caméra réelle : FOV de base à 70 km/h, monte sans pomper jusqu’à ~+10°, plus large en dérive', () => {
		const top = TOPS[1];
		const r = rig(top);
		const base = SPEED_FX.fov;
		r.d.speed = 70 * KMH;
		r.run(3, () => expect(r.camera.fov).toBe(base));
		let prev = r.camera.fov;
		// Accélération régulière jusqu'à la vitesse de pointe : le FOV ne redescend jamais.
		r.run(20, () => {
			r.d.speed = Math.min(top, r.d.speed + 9 * DT);
			expect(r.camera.fov).toBeGreaterThanOrEqual(prev - 1e-9);
			expect(r.camera.fov).toBeLessThanOrEqual(base + FOV_CAP);
			prev = r.camera.fov;
		});
		r.run(3);
		expect(r.camera.fov).toBeCloseTo(base + SPEED_FX.widen, 1);
		const straight = r.camera.fov;
		r.d.beta = 28 * DEG;
		r.run(3);
		expect(r.camera.fov).toBeGreaterThan(straight + 2);
		expect(r.camera.fov).toBeLessThanOrEqual(base + FOV_CAP);
	});

	test('prefers-reduced-motion : élargissement réduit de moitié, aucune secousse', () => {
		const r = rig(TOPS[0], { reduced: true });
		r.d.speed = TOPS[0];
		r.d.surface = 'gravel';
		r.run(4, () => {
			expect(r.chase.fx.shakeYaw).toBe(0);
			expect(r.chase.fx.shakePitch).toBe(0);
			expect(r.chase.fx.shakeLift).toBe(0);
		});
		expect(r.chase.fx.widen).toBeCloseTo(SPEED_FX.widen / 2, 1);
	});
});

describe('secousses', () => {
	test('nulles à l’arrêt', () => {
		const r = rig();
		r.d.surface = 'grass';
		r.run(3, () => {
			expect(r.chase.fx.shakeYaw).toBe(0);
			expect(r.chase.fx.shakePitch).toBe(0);
			expect(r.chase.fx.shakeLift).toBe(0);
		});
	});

	test('niveau : à peine sensible à 130 km/h, net à fond, un peu plus en dérive et sur gravier', () => {
		const top = TOPS[1];
		expect(shakeLevel(SPEED_FX.shakeFrom / 3.6 - 0.1, top, 0, 0)).toBe(0);
		expect(shakeLevel(130 * KMH, top, 0, 0)).toBeLessThan(0.02);
		expect(shakeLevel(top, top, 0, 0)).toBeCloseTo(SPEED_FX.shake, 6);
		expect(shakeLevel(top, top, 1, 0)).toBeGreaterThan(shakeLevel(top, top, 0, 0));
		expect(shakeLevel(top, top, 1, 0)).toBeLessThanOrEqual(SPEED_FX.shake * 1.25 + 1e-9);
		expect(shakeLevel(50 * KMH, top, 0, 1)).toBeGreaterThan(0.08);
		expect(shakeLevel(400, 30, 1, 1)).toBeLessThanOrEqual(SHAKE_AMP_CAP);
		expect(shakeHz(0, top)).toBe(SPEED_FX.shakeHzLow);
		expect(shakeHz(top, top)).toBe(SPEED_FX.shakeHzHigh);
	});

	test('bornées et continues, sans roulis, à fond en dérive sur gravier, chocs compris', () => {
		const r = rig(TOPS[2]);
		r.d.speed = TOPS[2];
		r.d.beta = 25 * DEG;
		r.d.surface = 'gravel';
		r.d.slip = 0.8;
		r.run(2);
		let prevY = r.chase.fx.shakeYaw;
		let prevP = r.chase.fx.shakePitch;
		let max = 0;
		let i = 0;
		const right = new Vector3();
		r.run(12, () => {
			if (++i % 150 === 0) r.d.impact = 4 + (i % 600) / 30; // chocs de 4 à 24 m/s
			const { shakeYaw: y, shakePitch: p, shakeLift: l } = r.chase.fx;
			expect(Math.abs(y)).toBeLessThanOrEqual(SHAKE_CAP);
			expect(Math.abs(p)).toBeLessThanOrEqual(SHAKE_CAP);
			expect(Math.abs(l)).toBeLessThanOrEqual(LIFT_CAP);
			// Pas de saut : au plus la pente du bruit (amplitude max, fréquence haute) sur une frame,
			// plus le coup de vitesse d'un choc.
			const slope = SHAKE_AMP_CAP * 2 * Math.PI * SPEED_FX.shakeHzHigh * 0.97 * DT + 0.3;
			expect(Math.abs(y - prevY)).toBeLessThan(slope);
			expect(Math.abs(p - prevP)).toBeLessThan(slope);
			max = Math.max(max, Math.abs(p));
			prevY = y;
			prevP = p;
			right.set(1, 0, 0).applyQuaternion(r.camera.quaternion);
			expect(Math.abs(right.y)).toBeLessThan(1e-9);
		});
		expect(max).toBeGreaterThan(0.15);
	});

	test('un choc se sent même à basse vitesse', () => {
		const r = rig();
		r.d.speed = 40 * KMH;
		r.run(1);
		r.d.impact = 1.5;
		let peak = 0;
		r.run(0.5, () => (peak = Math.max(peak, Math.abs(r.chase.fx.shakePitch))));
		expect(peak).toBeGreaterThan(0.12);
		expect(peak).toBeLessThan(SPEED_FX.shakeImpact + 0.05);
		// Bref : retombé sous 10 % de la crête en moins de 0,4 s.
		let after = 0;
		r.run(0.4);
		r.run(0.1, () => (after = Math.max(after, Math.abs(r.chase.fx.shakePitch))));
		expect(after).toBeLessThan(peak * 0.1);
	});
});

describe('setSpeedFx(false)', () => {
	test('FOV fixe et aucune secousse, même à fond, en dérive, sur l’herbe, avec des chocs', () => {
		const r = rig(TOPS[2]);
		r.chase.setSpeedFx(false);
		r.snap();
		r.d.surface = 'grass';
		let i = 0;
		r.run(15, () => {
			r.d.speed = Math.min(TOPS[2], r.d.speed + 12 * DT);
			r.d.beta = Math.sin(i / 50) * 0.5;
			if (++i % 60 === 0) r.d.impact = 12;
			expect(r.camera.fov).toBe(SPEED_FX.fov);
			expect(r.chase.fx.shakeYaw).toBe(0);
			expect(r.chase.fx.shakePitch).toBe(0);
			expect(r.chase.fx.shakeLift).toBe(0);
		});
	});

	test('coupé en roulant : retour en douceur puis FOV exactement de base', () => {
		const r = rig(TOPS[0]);
		r.d.speed = TOPS[0];
		r.run(4);
		expect(r.camera.fov).toBeGreaterThan(SPEED_FX.fov + 8);
		r.chase.setSpeedFx(false);
		let prev = r.camera.fov;
		r.run(0.2, () => {
			expect(prev - r.camera.fov).toBeLessThan(0.5); // pas de saut
			prev = r.camera.fov;
		});
		r.run(4);
		expect(r.camera.fov).toBe(SPEED_FX.fov);
		expect(r.chase.fx.shakePitch).toBe(0);
		expect(r.chase.fx.shakeYaw).toBe(0);
	});
});

describe('pivot en dérive', () => {
	test('la caméra suit plutôt la trajectoire que le cap, sans saut', () => {
		const r = rig(TOPS[1]);
		r.chase.setSpeedFx(false); // le pivot reste ; on isole les secousses
		r.d.speed = 25;
		r.run(2);
		const camYaw = () => {
			const c = r.camera.position;
			const p = r.car.state.position;
			return Math.atan2(c.x - p.x, c.z - p.z);
		};
		let prev = camYaw();
		// Coup de frein à main : la caisse pivote de 35° en 0,4 s, la trajectoire suit à peine.
		r.run(4, () => {
			if (r.d.beta < 35 * DEG) {
				const dBeta = (35 * DEG * DT) / 0.4;
				r.d.beta += dBeta;
				r.d.yaw -= dBeta * 0.8;
			}
			const y = camYaw();
			expect(Math.abs(y - prev)).toBeLessThan(0.05);
			prev = y;
		});
		const velYaw = r.d.yaw + r.d.beta;
		expect(Math.abs(camYaw() - velYaw)).toBeLessThan(Math.abs(camYaw() - r.d.yaw));
		expect(r.chase.fx.follow).toBeGreaterThan(0.7);
	});
});

describe('sol et snap', () => {
	const hills = (x: number, z: number) => 4 * Math.sin(z / 9) + 1.5 * Math.sin(x / 5) + 0.6 * Math.sin((x + z) / 2.3);

	for (const mode of ['chase', 'bumper'] as const) {
		test(`${mode} : jamais sous le terrain, effets à fond`, () => {
			const r = rig(TOPS[2], { world: flatWorld(hills, 'grass') });
			r.chase.setMode(mode);
			const g = newGround();
			let t = 0;
			const floor = mode === 'chase' ? CHASE.hardClearance : 0.25;
			r.run(20, () => {
				t += DT;
				r.d.speed = Math.min(TOPS[2], 5 + t * 8);
				r.d.yaw = Math.sin(t / 2) * 1.2;
				r.d.beta = Math.sin(t * 1.3) * 0.5;
				if (Math.round(t * 60) % 90 === 0) r.d.impact = 15;
				const c = r.camera.position;
				expect(c.y - r.world.groundAt(c.x, c.z, g).height).toBeGreaterThanOrEqual(floor - 1e-9);
			});
		});
	}

	test('snap après un reset : placé sans lissage, FOV de base, aucune secousse', () => {
		const r = rig(TOPS[2]);
		r.d.speed = TOPS[2];
		r.d.beta = 0.4;
		r.d.surface = 'gravel';
		r.run(5);
		r.car.state.position.set(300, 0, -900);
		Object.assign(r.d, { speed: 0, beta: 0, yaw: 1, surface: 'asphalt' });
		r.snap();
		expect(r.camera.fov).toBe(SPEED_FX.fov);
		expect(r.chase.fx.shakePitch).toBe(0);
		expect(r.chase.fx.shakeYaw).toBe(0);
		const c = r.camera.position;
		const p = r.car.state.position;
		expect(Math.hypot(c.x - p.x, c.z - p.z)).toBeCloseTo(CHASE.distance[0], 3);
		// Derrière la voiture, dans l'axe du cap.
		expect(Math.atan2(c.x - p.x, c.z - p.z)).toBeCloseTo(1, 3);
	});
});
