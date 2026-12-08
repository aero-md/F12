// Direction : réponse indicielle de toute la chaîne (rampe clavier du cockpit → CarInput.steer →
// lacet de la voiture). Retour joueur corrigé : « un délai, puis un virage brusque ». Cible : un seul
// étage de lissage (la rampe), un lacet qui part tout de suite, monte sans à-coup ni dépassement et
// se stabilise vite, un gain un peu plus bas qu'avant à vitesse moyenne et haute.
import { describe, expect, test } from 'bun:test';
import { STEERING, maxYawRate, steerCurve, steerCurveAt } from '../../src/car/dynamics';
import { PROFILES } from '../../src/car/profiles';
import { stepKeyboardSteer } from '../../src/ui/steering';
import { DT, input, openWorld, spawn, toSpeed } from './helpers';

const ALL = Object.values(PROFILES);

/** Touche droite maintenue 1,5 s à vitesse tenue : braquage et lacet à chaque frame. */
function keyStep(id: keyof typeof PROFILES, kmh: number) {
	const p = PROFILES[id];
	const world = openWorld();
	const { car } = spawn(p, world);
	const v = kmh / 3.6;
	toSpeed(car, world, v);
	const S: number[] = [];
	const R: number[] = [];
	let steer = 0;
	for (let i = 0; i < Math.round(1.5 / DT); i++) {
		steer = stepKeyboardSteer(steer, 1, DT, car.speed);
		const thr = Math.max(0, Math.min(1, 0.3 + (v - car.speed) * 0.8));
		car.update(DT, input(thr, 0, steer), world);
		// La voiture applique la commande telle quelle : pas de second filtre.
		expect(car.steer).toBe(steer);
		S.push(steer);
		R.push(car.turn);
	}
	const n = 30;
	const rss = R.slice(-n).reduce((a, b) => a + b, 0) / n;
	const first = (arr: number[], x: number) => (arr.findIndex((y) => y >= x) + 1) * DT;
	let stable = 0;
	for (let i = R.length - 1; i >= 0; i--)
		if (Math.abs(R[i] - rss) > 0.05 * rss) {
			stable = (i + 1) * DT;
			break;
		}
	let acc = 0;
	let jump = 0;
	let prevA = 0;
	for (let i = 1; i < R.length; i++) {
		const a = (R[i] - R[i - 1]) / DT;
		acc = Math.max(acc, Math.abs(a));
		if (i > 1) jump = Math.max(jump, Math.abs(a - prevA));
		prevA = a;
	}
	return {
		rss,
		radius: v / rss,
		steer10: first(S, 0.1),
		steerFull: first(S, 1),
		yaw10: first(R, 0.1 * rss),
		overshoot: Math.max(...R) / rss - 1,
		stable,
		acc,
		/** Plus grand saut d'accélération de lacet d'une frame à l'autre, rapporté au maximum. */
		jump: jump / acc,
	};
}

describe('direction au clavier : réponse indicielle', () => {
	for (const p of ALL) {
		for (const kmh of [50, 90]) {
			test(`${p.id} à ${kmh} km/h : part tout de suite, sans à-coup ni dépassement, stable en < 0,4 s`, () => {
				const r = keyStep(p.id, kmh);
				console.log(
					`${p.id} ${kmh} km/h : braquage 10 % ${(r.steer10 * 1000).toFixed(0)} ms, plein ${(r.steerFull * 1000).toFixed(0)} ms ; lacet ${r.rss.toFixed(2)} rad/s (rayon ${r.radius.toFixed(1)} m), 10 % à ${(r.yaw10 * 1000).toFixed(0)} ms, dépassement ${(r.overshoot * 100).toFixed(1)} %, stable à ${(r.stable * 1000).toFixed(0)} ms, accél. max ${r.acc.toFixed(1)} rad/s²`,
				);
				expect(r.steer10).toBeLessThan(0.05);
				expect(r.steerFull).toBeGreaterThanOrEqual(0.15);
				expect(r.steerFull).toBeLessThanOrEqual(0.25);
				// Pas de temps mort : le lacet suit la rampe à moins d'une centaine de ms.
				expect(r.yaw10).toBeLessThan(0.1);
				expect(r.overshoot).toBeLessThan(0.1);
				expect(r.stable).toBeLessThan(0.4);
				// Accélération de lacet bornée par ce que demande la rampe, et continue (pas d'à-coup).
				expect(r.acc).toBeLessThan((1.3 * r.rss) / r.steerFull);
				expect(r.jump).toBeLessThan(0.25);
			});
		}
	}
});

describe('gain du volant', () => {
	test('courbe progressive : monotone, sans coude, pleine butée = 1', () => {
		let prev = 0;
		let prevSlope = Infinity;
		for (let s = 0.01; s <= 1.0001; s += 0.01) {
			const f = steerCurve(s);
			const slope = (f - prev) / 0.01;
			expect(f).toBeGreaterThan(prev);
			// Pente décroissante sans saut : le lacet ne sature jamais d'un coup.
			expect(slope).toBeLessThanOrEqual(prevSlope + 1e-9);
			expect(prevSlope === Infinity ? 0 : prevSlope - slope).toBeLessThan(0.05);
			prev = f;
			prevSlope = slope;
		}
		expect(steerCurve(1)).toBeCloseTo(1, 9);
		expect(steerCurve(-0.5)).toBeCloseTo(-steerCurve(0.5), 9);
	});

	// Deux demandes successives : un volant un peu moins sensible en ville et sur route (50-90 km/h),
	// puis plus de sous-virage à haute vitesse. Au-delà de ~100 km/h la BUTÉE porte donc plus loin
	// qu'avant, mais le petit braquage reste doux (pente au centre plus basse qu'avant).
	test('un peu plus bas qu’avant en ville et sur route, la butée porte loin à haute vitesse', () => {
		// Ancien modèle : pleine butée plafonnée à 1,6 g × adhérence au-delà de ~30 km/h, pente au centre 1,6.
		const grip = 1.05;
		const old = (kmh: number) => (1.6 * grip * 9.81) / (kmh / 3.6);
		for (const kmh of [50, 90]) {
			const now = maxYawRate(kmh / 3.6, grip);
			expect(now).toBeLessThan(old(kmh) * 0.97);
			expect(now).toBeGreaterThan(old(kmh) * 0.8);
		}
		for (const kmh of [150, 180]) {
			const u = kmh / 3.6;
			expect(maxYawRate(u, grip)).toBeGreaterThan(old(kmh) * 1.25);
			// Petit braquage (0,1) : pas plus nerveux qu'avant (ancienne pente au centre × ancienne butée).
			expect(steerCurveAt(0.1, u) * maxYawRate(u, grip)).toBeLessThan(0.1 * 1.6 * old(kmh));
		}
		expect(STEERING.turnHigh).toBeLessThan(STEERING.turnLow);
	});
});
