import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import type { CarState } from '../../src/core/types';
import { GamepadSource, PAD, PAD_TUNE, RumbleLogic, stickSteer, triggerCurve } from '../../src/ui/gamepad';
import { Controls } from '../../src/ui/input';

describe('stick de direction', () => {
	test('zone morte radiale, sans saut à la sortie', () => {
		const d = PAD_TUNE.stickDead;
		expect(stickSteer(d * 0.9, 0)).toBe(0);
		expect(stickSteer(0.06, 0.06)).toBe(0); // diagonale dans le rayon : rien
		expect(stickSteer(Number.NaN, 0)).toBe(0);
		// Juste après la zone morte : presque 0 (pas la valeur brute 0,1).
		expect(Math.abs(stickSteer(d + 0.005, 0))).toBeLessThan(0.005);
		// Continuité : aucun écart > 0,02 entre deux positions voisines (pas de 0,002).
		let prev = 0;
		for (let x = 0; x <= 1.0001; x += 0.002) {
			const v = stickSteer(x, 0);
			expect(Math.abs(v - prev)).toBeLessThan(0.02);
			expect(v).toBeGreaterThanOrEqual(prev);
			prev = v;
		}
	});

	test('butée atteinte avant le bord physique, signe conservé', () => {
		expect(stickSteer(PAD_TUNE.stickOuter, 0)).toBe(1);
		expect(stickSteer(-1, 0)).toBe(-1);
		expect(stickSteer(0.5, 0)).toBeGreaterThan(0);
		expect(stickSteer(-0.5, 0)).toBeCloseTo(-stickSteer(0.5, 0), 9);
		// Stick poussé en haut, un peu à droite : faible braquage, du bon côté.
		const v = stickSteer(0.15, -0.9);
		expect(v).toBeGreaterThan(0);
		expect(v).toBeLessThan(0.1);
	});

	test('courbe : petites corrections fines, plus fines qu’en linéaire', () => {
		const lin = { ...PAD_TUNE, stickExpo: 1 };
		for (const x of [0.2, 0.35, 0.5]) expect(stickSteer(x, 0)).toBeLessThan(stickSteer(x, 0, lin) * 0.8);
		// À mi-course : environ un tiers du braquage (expo ~1,7).
		expect(stickSteer(0.53, 0)).toBeGreaterThan(0.2);
		expect(stickSteer(0.53, 0)).toBeLessThan(0.4);
		// Gain local près du centre faible (précision), fort en bout de course.
		const slope = (x: number) => (stickSteer(x + 0.01, 0) - stickSteer(x, 0)) / 0.01;
		expect(slope(0.15)).toBeLessThan(0.6);
		expect(slope(0.85)).toBeGreaterThan(1.2);
	});
});

describe('gâchettes', () => {
	const t = PAD_TUNE;
	test('zone morte basse, butée, courbe', () => {
		expect(triggerCurve(0.03, t.triggerDead, t.triggerOuter, t.throttleExpo)).toBe(0);
		expect(triggerCurve(Number.NaN, t.triggerDead, t.triggerOuter, t.throttleExpo)).toBe(0);
		expect(triggerCurve(t.triggerOuter, t.triggerDead, t.triggerOuter, t.throttleExpo)).toBe(1);
		expect(triggerCurve(1, t.triggerDead, t.triggerOuter, t.brakeExpo)).toBe(1);
		const half = triggerCurve(0.5, t.triggerDead, t.triggerOuter, t.throttleExpo);
		expect(half).toBeLessThan(0.5);
		expect(half).toBeGreaterThan(0.3);
		expect(triggerCurve(t.triggerDead + 0.005, t.triggerDead, t.triggerOuter, t.throttleExpo)).toBeLessThan(0.01);
	});
});

function car(over: Partial<CarState> = {}): CarState {
	return { speed: 20, slip: 0, surface: 'asphalt', impact: 0, airborne: false, ...over } as CarState;
}
const DT = 1 / 60;

describe('vibrations (logique)', () => {
	test('rien sur l’asphalte en ligne droite', () => {
		const r = new RumbleLogic();
		for (let i = 0; i < 120; i++) expect(r.step(DT, car(), true)).toBeNull();
	});

	test('glisse : moteur léger, renouvelé par impulsions courtes', () => {
		const r = new RumbleLogic();
		const sends: number[] = [];
		for (let i = 0; i < 60; i++) {
			const c = r.step(DT, car({ slip: 0.8 }), true);
			if (c && c !== 'stop') {
				sends.push(i);
				expect(c.weak).toBeGreaterThan(0.1);
				expect(c.weak).toBeLessThanOrEqual(PAD_TUNE.rumbleSlip);
				expect(c.strong).toBe(0);
				expect(c.duration).toBeLessThanOrEqual(200);
			}
		}
		// ~10 renouvellements par seconde, pas à chaque frame.
		expect(sends.length).toBeGreaterThan(6);
		expect(sends.length).toBeLessThan(14);
	});

	test('gravier : moteur lourd, granuleux ; herbe plus douce ; rien en l’air', () => {
		const gravel = new RumbleLogic().step(DT, car({ surface: 'gravel' }), true);
		const grass = new RumbleLogic().step(DT, car({ surface: 'grass' }), true);
		if (!gravel || gravel === 'stop' || !grass || grass === 'stop') throw new Error('commande attendue');
		expect(gravel.strong).toBeGreaterThan(grass.strong);
		expect(new RumbleLogic().step(DT, car({ surface: 'gravel', airborne: true }), true)).toBeNull();
		expect(new RumbleLogic().step(DT, car({ surface: 'gravel', speed: 0 }), true)).toBeNull();
	});

	test('choc : impulsion brève et prioritaire, proportionnelle', () => {
		const r = new RumbleLogic();
		const soft = r.step(DT, car({ impact: 3 }), true);
		const r2 = new RumbleLogic();
		const hard = r2.step(DT, car({ impact: 14 }), true);
		if (!soft || soft === 'stop' || !hard || hard === 'stop') throw new Error('commande attendue');
		expect(hard.strong).toBeGreaterThan(soft.strong);
		expect(hard.duration).toBeGreaterThan(soft.duration);
		expect(hard.duration).toBeLessThanOrEqual(260);
		// Pendant l'impulsion, la glisse n'écrase pas le choc.
		expect(r2.step(DT, car({ slip: 1 }), true)).toBeNull();
		// Après, la glisse reprend.
		let resumed = false;
		for (let i = 0; i < 30 && !resumed; i++) {
			const c = r2.step(DT, car({ slip: 1 }), true);
			resumed = !!c && c !== 'stop' && c.weak > 0;
		}
		expect(resumed).toBe(true);
	});

	test('jamais permanentes : coupées à la fin de la cause, atténuées si ça dure', () => {
		const r = new RumbleLogic();
		let first = 0;
		let late = 0;
		for (let i = 0; i < 60 * 8; i++) {
			const c = r.step(DT, car({ surface: 'gravel' }), true);
			if (c && c !== 'stop') {
				if (i < 30) first = Math.max(first, c.strong);
				if (i > 60 * 7) late = Math.max(late, c.strong);
			}
		}
		expect(late).toBeLessThan(first * 0.6);
		expect(r.step(DT, car(), true)).toBe('stop');
		expect(r.step(DT, car(), true)).toBeNull();
	});

	test('pause : coupure immédiate, puis silence', () => {
		const r = new RumbleLogic();
		r.step(DT, car({ slip: 1 }), true);
		expect(r.step(DT, car({ slip: 1 }), false)).toBe('stop');
		for (let i = 0; i < 30; i++) expect(r.step(DT, car({ slip: 1, impact: 10 }), false)).toBeNull();
	});

	test('interrupteur général', () => {
		const r = new RumbleLogic({ ...PAD_TUNE, rumble: false });
		expect(r.step(DT, car({ impact: 14 }), true)).toBeNull();
	});
});

describe('GamepadSource (manette simulée)', () => {
	const calls: string[] = [];
	const actuator = {
		playEffect(type: string, p: { strongMagnitude: number; weakMagnitude: number; duration: number }) {
			calls.push(`${type} ${p.strongMagnitude.toFixed(2)} ${p.weakMagnitude.toFixed(2)} ${p.duration}`);
			return Promise.resolve('complete');
		},
		reset() {
			calls.push('reset');
			return Promise.resolve('complete');
		},
	};
	const buttons = Array.from({ length: 17 }, () => ({ pressed: false, touched: false, value: 0 }));
	const pad = { connected: true, timestamp: 1, axes: [0, 0, 0, 0], buttons, vibrationActuator: actuator };
	const nav = globalThis.navigator as unknown as { getGamepads?: () => unknown[] };
	const had = 'getGamepads' in nav;
	const prevGet = nav.getGamepads;

	beforeAll(() => {
		nav.getGamepads = () => [pad];
	});
	afterAll(() => {
		if (had) nav.getGamepads = prevGet;
		else delete nav.getGamepads;
	});

	test('stick et gâchettes mis en forme, appliqués tels quels par Controls', () => {
		const c = new Controls();
		const src = new GamepadSource(c);
		pad.axes[0] = 0.5;
		buttons[PAD.RT].value = 0.5;
		buttons[PAD.LT].value = 0.02;
		src.poll();
		expect(c.padSteer).toBeCloseTo(stickSteer(0.5, 0), 9);
		expect(c.padThrottle).toBeCloseTo(triggerCurve(0.5, PAD_TUNE.triggerDead, PAD_TUNE.triggerOuter, PAD_TUNE.throttleExpo), 9);
		expect(c.padBrake).toBe(0);
		c.speed = 30;
		expect(c.read(DT).steer).toBe(c.padSteer); // pas de rampe clavier sur le stick
		src.dispose();
		pad.axes[0] = 0;
		buttons[PAD.RT].value = 0;
	});

	test('vibre en glisse, se coupe en pause et à la fermeture', () => {
		calls.length = 0;
		const src = new GamepadSource(new Controls());
		src.poll();
		for (let i = 0; i < 20; i++) src.feel(DT, car({ slip: 0.9 }), true);
		expect(calls.some((c) => c.startsWith('dual-rumble 0.00'))).toBe(true);
		calls.length = 0;
		src.feel(DT, car({ slip: 0.9 }), false);
		expect(calls).toEqual(['reset']);
		for (let i = 0; i < 10; i++) src.feel(DT, car({ slip: 0.9 }), false);
		expect(calls).toEqual(['reset']);
		calls.length = 0;
		src.feel(DT, car({ impact: 12 }), true);
		expect(calls[0]).toMatch(/^dual-rumble 0\.[6-9]/);
		src.dispose();
		expect(calls.at(-1)).toBe('reset');
	});
});
