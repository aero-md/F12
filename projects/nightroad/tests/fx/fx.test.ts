import { describe, expect, test } from 'bun:test';
import * as THREE from 'three';
import { shared } from '../../src/core/shared';
import type { Car, CarState, Surface, WheelState } from '../../src/core/types';
import { createFx } from '../../src/fx';
import { STRIDE } from '../../src/fx/traces';
import { markStrength, MAX_PARTICLES, MAX_SEGMENTS, PRESETS, SMOKE, TRACES } from '../../src/fx/tune';

/** Voiture factice : 4 roues alignées, qu'on fait avancer en ligne droite vers -Z. */
function fakeCar() {
	const wheel = (x: number, z: number): WheelState => ({ contact: new THREE.Vector3(x, 0, z), slip: 0, grounded: true, surface: 'asphalt' });
	const object = new THREE.Group();
	const anchor = () => {
		const o = new THREE.Object3D();
		object.add(o);
		return o;
	};
	const anchors = {
		headlightL: anchor(),
		headlightR: anchor(),
		taillightL: anchor(),
		taillightR: anchor(),
		cameraTarget: anchor(),
		bumperCam: anchor(),
	};
	const offsets = [
		[-0.74, -1.31],
		[0.74, -1.31],
		[-0.74, 1.31],
		[0.74, 1.31],
	] as const;
	const wheels = offsets.map(([x, z]) => wheel(x, z)) as unknown as CarState['wheels'];
	const state = {
		position: object.position,
		quaternion: object.quaternion,
		forward: new THREE.Vector3(0, 0, -1),
		velocity: new THREE.Vector3(0, 0, -15),
		braking: false,
		reversing: false,
		wheels,
	} as unknown as CarState;
	const car = { object, anchors, state } as unknown as Car;
	return {
		car,
		state,
		/** Avance de dz (m) et règle la glisse des roues. */
		step(dz: number, slip: number[], opts: { grounded?: boolean; surface?: Surface } = {}) {
			object.position.z -= dz;
			for (let i = 0; i < 4; i++) {
				const w = wheels[i];
				w.contact.set(offsets[i][0], 0, offsets[i][1] + object.position.z);
				w.slip = slip[i];
				w.grounded = opts.grounded ?? true;
				w.surface = opts.surface ?? 'asphalt';
			}
		},
	};
}

function setup(quality: 'low' | 'medium' | 'high' = 'medium') {
	shared.uTime.value = 0;
	const scene = new THREE.Scene();
	const fc = fakeCar();
	const fx = createFx({ scene, car: fc.car, quality }) as ReturnType<typeof createFx> & {
		traces: { committed: number; array: Float32Array };
		smoke: { emitted: number; array: Float32Array };
	};
	const dt = 1 / 60;
	const run = (frames: number, dz: number, slip: number[], opts?: Parameters<typeof fc.step>[2]) => {
		for (let f = 0; f < frames; f++) {
			shared.uTime.value += dt;
			fc.step(dz, slip, opts);
			fx.update(dt);
		}
	};
	return { scene, fx, run, fc };
}

const DRIFT = [0.34, 0.34, 0.95, 0.95];
const NONE = [0, 0, 0, 0];

describe('glisse → opacité', () => {
	test('nulle au seuil, pleine à 1, croissante', () => {
		expect(markStrength(0.2, 0.3)).toBe(0);
		expect(markStrength(0.3, 0.3)).toBe(0);
		expect(markStrength(1, 0.3)).toBeCloseTo(1);
		expect(markStrength(0.6, 0.3)).toBeGreaterThan(markStrength(0.4, 0.3));
	});
});

describe('préréglages', () => {
	test('low < medium < high, low garde peu de fumée', () => {
		expect(PRESETS.low.traceSegments).toBeLessThan(PRESETS.medium.traceSegments);
		expect(PRESETS.medium.traceSegments).toBeLessThan(PRESETS.high.traceSegments);
		expect(PRESETS.low.smokeParticles).toBeLessThan(PRESETS.medium.smokeParticles);
		expect(PRESETS.low.smokeRate).toBeLessThan(1);
		expect(MAX_SEGMENTS).toBe(PRESETS.high.traceSegments);
		expect(MAX_PARTICLES).toBe(PRESETS.high.smokeParticles);
	});
});

describe('effets', () => {
	test('deux maillages ajoutés à la scène, retirés par dispose', () => {
		const { scene, fx } = setup();
		expect(scene.getObjectByName('fx.traces')).toBeDefined();
		expect(scene.getObjectByName('fx.smoke')).toBeDefined();
		fx.dispose();
		expect(scene.getObjectByName('fx.traces')).toBeUndefined();
		expect(scene.getObjectByName('fx.smoke')).toBeUndefined();
	});

	test('rien sans glisse', () => {
		const { fx, run } = setup();
		run(120, 0.3, NONE);
		expect(fx.traces.committed).toBe(0);
		expect(fx.smoke.emitted).toBe(0);
	});

	test('un drift laisse des traces et de la fumée, surtout derrière', () => {
		const { fx, run } = setup();
		run(60, 0.25, DRIFT); // 15 m
		// 2 roues arrière (et les avant à peine au-dessus du seuil) : ~15 m / 0,3 m par roue.
		expect(fx.traces.committed).toBeGreaterThan(80);
		expect(fx.smoke.emitted).toBeGreaterThan(10);
	});

	test('les traces sont posées au sol, légèrement au-dessus, et larges d’un pneu', () => {
		const { fx, run } = setup();
		run(30, 0.25, [0, 0, 1, 0]);
		const a = fx.traces.array;
		const slot = 4; // premier segment validé (les 4 premiers quads sont les vivants)
		const o = slot * 4 * STRIDE;
		const y = a[o + 1];
		expect(y).toBeGreaterThan(0.005);
		expect(y).toBeLessThan(0.05);
		const width = Math.hypot(a[o] - a[o + STRIDE], a[o + 2] - a[o + STRIDE + 2]);
		expect(width).toBeCloseTo(TRACES.largeur, 3);
		// Roue arrière gauche : x = -0,74.
		expect((a[o] + a[o + STRIDE]) / 2).toBeCloseTo(-0.74, 2);
		// Opacité non nulle, gomme sombre.
		expect(a[o + 9]).toBeGreaterThan(0.3);
		expect(a[o + 6]).toBeLessThan(0.05);
	});

	test('le ruban se coupe en l’air et reprend au sol, sans segment à travers le saut', () => {
		const { fx, run } = setup();
		run(20, 0.25, [0, 0, 1, 0]);
		const before = fx.traces.committed;
		run(20, 0.25, [0, 0, 1, 0], { grounded: false });
		expect(fx.traces.committed).toBeLessThanOrEqual(before + 1);
		const mid = fx.traces.committed;
		run(20, 0.25, [0, 0, 1, 0]);
		expect(fx.traces.committed).toBeGreaterThan(mid);
		// Aucun segment plus long qu'un petit pas.
		const a = fx.traces.array;
		for (let q = 4; q < 4 + fx.traces.committed; q++) {
			const o = q * 4 * STRIDE;
			const len = Math.hypot(a[o] - a[o + 2 * STRIDE], a[o + 2] - a[o + 2 * STRIDE + 2]);
			expect(len).toBeLessThan(1);
		}
	});

	test('couleur selon le revêtement : terre plus claire que la gomme', () => {
		const a = setup();
		a.run(30, 0.25, [0, 0, 1, 0], { surface: 'asphalt' });
		const b = setup();
		b.run(30, 0.25, [0, 0, 1, 0], { surface: 'gravel' });
		const o = 4 * 4 * STRIDE;
		expect(b.fx.traces.array[o + 6]).toBeGreaterThan(a.fx.traces.array[o + 6]);
	});

	test('tampon circulaire : jamais plus que la capacité, sans erreur au bouclage', () => {
		const { fx, run } = setup('low');
		run(2000, 0.6, DRIFT);
		expect(fx.traces.committed).toBeGreaterThan(PRESETS.low.traceSegments);
		expect(fx.traces.array.length).toBe((4 + MAX_SEGMENTS) * 4 * STRIDE);
	});

	test('la fumée respecte son budget : pas de bouffée vivante écrasée', () => {
		const { fx, run } = setup('low');
		const save = SMOKE.densite;
		SMOKE.densite = 80;
		run(240, 0.25, [1, 1, 1, 1]);
		SMOKE.densite = save;
		const a = fx.smoke.array;
		const now = shared.uTime.value;
		let alive = 0;
		for (let i = 0; i < PRESETS.low.smokeParticles; i++) {
			const o = i * 16;
			if (a[o + 11] > 0 && now - a[o + 3] < a[o + 7]) alive++;
		}
		expect(alive).toBeLessThanOrEqual(PRESETS.low.smokeParticles);
		expect(alive).toBeGreaterThan(PRESETS.low.smokeParticles / 2);
	});

	test('fumée : durée de vie dans les bornes, poussière brune hors asphalte', () => {
		const { fx, run } = setup();
		run(60, 0.25, [0, 0, 1, 1], { surface: 'grass' });
		const a = fx.smoke.array;
		expect(fx.smoke.emitted).toBeGreaterThan(0);
		for (let i = 0; i < fx.smoke.emitted; i++) {
			const o = i * 16;
			expect(a[o + 7]).toBeGreaterThanOrEqual(SMOKE.vieMin * 0.8 - 1e-6);
			expect(a[o + 7]).toBeLessThanOrEqual(SMOKE.vieMax + 1e-6);
			expect(a[o + 12]).toBeGreaterThan(a[o + 14]); // r > b : brun
		}
	});

	test('reset efface tout', () => {
		const { fx, run } = setup();
		run(60, 0.25, DRIFT);
		fx.reset();
		expect(fx.traces.committed).toBe(0);
		expect(fx.smoke.emitted).toBe(0);
		expect(fx.traces.array.every((v) => v === 0)).toBe(true);
		expect(fx.smoke.array.every((v) => v === 0)).toBe(true);
	});

	test('setQuality change la capacité et repart propre', () => {
		const { fx, run, scene } = setup('medium');
		run(30, 0.25, DRIFT);
		fx.setQuality('low');
		expect(fx.traces.committed).toBe(0);
		run(30, 0.25, DRIFT);
		expect(fx.traces.committed).toBeGreaterThan(0);
		const smoke = scene.getObjectByName('fx.smoke') as THREE.Mesh<THREE.InstancedBufferGeometry>;
		expect(smoke.geometry.instanceCount).toBe(PRESETS.low.smokeParticles);
	});
});
