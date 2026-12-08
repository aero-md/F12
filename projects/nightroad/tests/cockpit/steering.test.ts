import { describe, expect, test } from 'bun:test';
import { Controls } from '../../src/ui/input';
import {
	KEYBOARD_STEER,
	approach,
	approachSnap,
	padToSteer,
	shapeAxis,
	shapeTrigger,
	slideAngle,
	speedBlend,
	stepKeyboardSteer,
	stepPedal,
} from '../../src/ui/steering';

/** Temps (s) pour atteindre `goal` en partant de `from`, cible maintenue. */
function timeTo(from: number, target: number, goal: number, speed: number, dt = 1 / 60): number {
	let v = from;
	let t = 0;
	while (Math.abs(v - goal) > 1e-6 && t < 10) {
		v = stepKeyboardSteer(v, target, dt, speed);
		t += dt;
	}
	return t;
}

describe('volant au clavier', () => {
	test('part dès la première frame, sans être instantané', () => {
		const v = stepKeyboardSteer(0, 1, 1 / 60, 0);
		expect(v).toBeGreaterThan(0.05);
		expect(v).toBeLessThan(0.15);
	});

	test('atteint la butée et ne la dépasse pas', () => {
		let v = 0;
		for (let i = 0; i < 600; i++) v = stepKeyboardSteer(v, 1, 1 / 60, 10);
		expect(v).toBe(1);
		for (let i = 0; i < 600; i++) v = stepKeyboardSteer(v, -1, 1 / 60, 10);
		expect(v).toBe(-1);
	});

	// Ancien réglage : 0,36 s à l'arrêt, 1,2 s vite (le « délai puis virage brusque »). La douceur à
	// haute vitesse vient maintenant surtout de la voiture (moins de lacet par unité de braquage).
	test('rapide à toutes les vitesses, un peu plus doux vite', () => {
		const slow = timeTo(0, 1, 1, 0);
		const fast = timeTo(0, 1, 1, 40);
		expect(fast).toBeGreaterThan(slow);
		expect(slow).toBeGreaterThan(0.12);
		expect(fast).toBeLessThan(0.3);
	});

	for (const kmh of [50, 90]) {
		test(`réponse indicielle à ${kmh} km/h : 10 % en < 50 ms, monotone, cible en 0,15-0,25 s`, () => {
			const dt = 1 / 60;
			const speed = kmh / 3.6;
			let v = 0;
			let prev = 0;
			let t10 = -1;
			let tFull = -1;
			let max = 0;
			for (let i = 1; i <= 60; i++) {
				v = stepKeyboardSteer(v, 1, dt, speed);
				expect(v).toBeGreaterThanOrEqual(prev);
				prev = v;
				max = Math.max(max, v);
				if (t10 < 0 && v >= 0.1) t10 = i * dt;
				if (tFull < 0 && v >= 1) tFull = i * dt;
			}
			expect(t10).toBeGreaterThan(0);
			expect(t10).toBeLessThan(0.05);
			expect(tFull).toBeGreaterThanOrEqual(0.15);
			expect(tFull).toBeLessThanOrEqual(0.25);
			expect(max).toBe(1);
		});
	}

	test('revient au centre quand on lâche', () => {
		expect(timeTo(1, 0, 0, 0)).toBeLessThan(0.35);
		expect(timeTo(1, 0, 0, 40)).toBeLessThan(0.6);
		expect(stepKeyboardSteer(0.00001, 0, 1 / 60, 0)).toBe(0);
	});

	test('contre-braquage plus rapide que la rampe', () => {
		let v = 1;
		let counter = 0;
		while (v > 0) {
			v = stepKeyboardSteer(v, -1, 1 / 60, 30);
			counter += 1 / 60;
		}
		const ramp = timeTo(0, 1, 1, 30);
		expect(counter).toBeLessThan(ramp);
	});

	test('survirage : la rampe vers le contre-braquage s’accélère, pas l’autre', () => {
		const slide = 0.3; // la vitesse part à droite : contre-braquer = braquer à droite
		const n = (from: number, target: number, s: number) => {
			let v = from;
			let k = 0;
			while (v !== target && k++ < 600) v = stepKeyboardSteer(v, target, 1 / 60, 20, s);
			return k;
		};
		// Touche opposée, volant relâché : plus vite avec la dérive.
		expect(n(-1, 1, slide)).toBeLessThan(n(-1, 1, 0) * 0.7);
		expect(n(-1, 0, slide)).toBeLessThan(n(-1, 0, 0) * 0.7);
		// Braquer vers l'intérieur (entretenir la glisse) : inchangé.
		expect(n(0, -1, slide)).toBe(n(0, -1, 0));
		// Petite dérive : pas d'effet.
		expect(n(-1, 1, KEYBOARD_STEER.slideMin * 0.5)).toBe(n(-1, 1, 0));
	});

	test('slideAngle : signe du contre-braquage, nul à l’arrêt', () => {
		const fwd = { x: 0, z: -1 };
		// Vitesse qui part à droite du nez (+X) : contre-braquage à droite, positif.
		expect(slideAngle({ x: 5, z: -20 }, fwd)).toBeGreaterThan(0.2);
		expect(slideAngle({ x: -5, z: -20 }, fwd)).toBeLessThan(-0.2);
		expect(slideAngle({ x: 0, z: -20 }, fwd)).toBe(0);
		expect(slideAngle({ x: 1, z: -1 }, fwd)).toBe(0);
	});

	test('indépendant du framerate (à la quantification près)', () => {
		const a = timeTo(0, 1, 1, 15, 1 / 30);
		const b = timeTo(0, 1, 1, 15, 1 / 144);
		expect(Math.abs(a - b)).toBeLessThan(1 / 30 + 1e-9);
	});

	test('speedBlend borné et monotone', () => {
		expect(speedBlend(0, KEYBOARD_STEER.speedRef)).toBe(0);
		expect(speedBlend(-1000, KEYBOARD_STEER.speedRef)).toBe(1);
		expect(speedBlend(10, 32)).toBeLessThan(speedBlend(20, 32));
	});
});

describe('Controls : un seul étage de lissage', () => {
	test('stick analogique : appliqué tel quel, sans la rampe clavier', () => {
		const c = new Controls();
		c.speed = 25;
		c.padSteer = 0.7;
		expect(c.read(1 / 60).steer).toBe(0.7);
		c.padSteer = -0.3;
		expect(c.read(1 / 60).steer).toBe(-0.3);
	});

	test('clavier : rampe dès la première frame', () => {
		const c = new Controls();
		c.speed = 14;
		c.keys.add('ArrowRight');
		const first = c.read(1 / 60).steer;
		expect(first).toBeGreaterThan(0.05);
		expect(first).toBeLessThan(0.15);
		for (let i = 0; i < 15; i++) c.read(1 / 60);
		expect(c.read(1 / 60).steer).toBe(1);
		c.keys.clear();
		for (let i = 0; i < 15; i++) c.read(1 / 60);
		expect(c.read(1 / 60).steer).toBe(0);
	});
});

describe('pédales et axes', () => {
	test('pédale numérique : montée en ~0,17 s, relâché plus vif', () => {
		let p = 0;
		for (let i = 0; i < 10; i++) p = stepPedal(p, true, 1 / 60);
		expect(p).toBeCloseTo(1, 9);
		p = stepPedal(p, true, 1 / 60);
		expect(p).toBe(1);
		for (let i = 0; i < 6; i++) p = stepPedal(p, false, 1 / 60);
		expect(p).toBeLessThan(0.15);
	});

	test('stick : zone morte, signe, butée', () => {
		expect(shapeAxis(0.05)).toBe(0);
		expect(shapeAxis(-0.11)).toBe(0);
		expect(shapeAxis(1)).toBe(1);
		expect(shapeAxis(-1)).toBe(-1);
		expect(shapeAxis(0.5)).toBeGreaterThan(0);
		expect(shapeAxis(0.5)).toBeLessThan(0.5);
		expect(shapeAxis(Number.NaN)).toBe(0);
	});

	test('gâchette', () => {
		expect(shapeTrigger(0.02)).toBe(0);
		expect(shapeTrigger(1)).toBe(1);
		expect(shapeTrigger(0.52)).toBeCloseTo(0.5, 5);
	});

	test('barre tactile : centre mort, bords à ±1', () => {
		expect(padToSteer(150, 100, 100)).toBe(0);
		expect(padToSteer(100, 100, 100)).toBe(-1);
		expect(padToSteer(200, 100, 100)).toBe(1);
		expect(padToSteer(500, 100, 100)).toBe(1);
		expect(padToSteer(175, 100, 100)).toBeGreaterThan(0.3);
		expect(padToSteer(150, 100, 0)).toBe(0);
	});

	test('approachSnap : glisse puis se pose exactement (échelle du compte-tours)', () => {
		let v = 10000;
		let frames = 0;
		while (v !== 8000 && frames < 600) {
			v = approachSnap(v, 8000, 9, 1 / 60, 2);
			frames++;
		}
		expect(v).toBe(8000);
		// Ni instantané, ni interminable : ~0,5 à 1 s.
		expect(frames).toBeGreaterThan(20);
		expect(frames).toBeLessThan(90);
		expect(approachSnap(Number.NaN, 9000, 9, 1 / 60, 2)).toBe(9000);
	});

	test('approach converge', () => {
		let v = 0;
		for (let i = 0; i < 120; i++) v = approach(v, 1, 16, 1 / 60);
		expect(v).toBeCloseTo(1, 4);
	});
});
