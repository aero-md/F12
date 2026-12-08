// Rebond doux sur les glissières, parois et lisières (retour joueur : sorties trop frustrantes).
// La voiture est renvoyée vers la route avec une restitution modérée, son cap se réaligne un peu
// sur la route, frotter coûte peu, un choc de face freine plus sans jamais bloquer net, jamais de
// toupie. Route droite du stub : murs à x = ±4,5 m, cap tourné vers le mur droit.
import { describe, expect, test } from 'bun:test';
import { PROFILES } from '../../src/car/profiles';
import { DT, deg, input, launch } from './helpers';

const ALL = Object.values(PROFILES);

/** Choc à `kmh`, `angle`° vers le mur, volant `steer` tenu (vers le mur si > 0), gaz pour tenir à peu près la vitesse. */
function hit(id: keyof typeof PROFILES, kmh: number, angle: number, steer = 0, seconds = 3, sampleAt = 0.6) {
	const { car, world } = launch(PROFILES[id], kmh, angle);
	let t0 = -1;
	let vHit = 0;
	let vAfter = 0;
	let impacts = 0;
	let maxImpact = 0;
	let maxYawRate = 0;
	let maxHeading = 0;
	let xAt = 0;
	let headingAfter = 0;
	const n = Math.round(seconds / DT);
	for (let i = 0; i < n; i++) {
		const v0 = Math.hypot(car.vx, car.vz);
		const yaw0 = car.yaw;
		car.update(DT, input(0.3, 0, steer), world);
		if (car.impact > 0) {
			impacts++;
			maxImpact = Math.max(maxImpact, car.impact);
			if (t0 < 0) {
				t0 = i;
				vHit = v0;
				xAt = car.px;
			}
		}
		if (t0 >= 0) {
			maxYawRate = Math.max(maxYawRate, Math.abs(car.yaw - yaw0) / DT);
			// Angle du nez vers le mur droit (+ = vers le mur), en degrés : cap = -yaw.
			maxHeading = Math.max(maxHeading, Math.abs(deg(car.yaw)));
			if (i - t0 === Math.round(sampleAt / DT)) {
				vAfter = Math.hypot(car.vx, car.vz);
				headingAfter = -deg(car.yaw);
			}
		}
	}
	return { impacts, maxImpact, vHit, vAfter, keep: vAfter / vHit, maxYawRate, maxHeading, headingAfter, xAt, xEnd: car.px, vEnd: Math.hypot(car.vx, car.vz) };
}

describe('murs : rebond doux', () => {
	for (const p of ALL) {
		test(`${p.id} : on frôle la glissière à 90 km/h (8°) → renvoyée vers la route, presque sans perte`, () => {
			const r = hit(p.id, 90, 8);
			console.log(`${p.id} frôle 90 km/h 8° : impact ${r.maxImpact.toFixed(1)} m/s, vitesse gardée ${(r.keep * 100).toFixed(0)} %, cap après ${r.headingAfter.toFixed(1)}°, lacet max ${r.maxYawRate.toFixed(2)} rad/s, x ${r.xAt.toFixed(2)} → ${r.xEnd.toFixed(2)}`);
			expect(r.impacts).toBe(1);
			expect(r.keep).toBeGreaterThan(0.95);
			// Nez réaligné : parallèle au mur, un peu tourné vers la route, pas davantage.
			expect(r.headingAfter).toBeLessThan(0);
			expect(r.headingAfter).toBeGreaterThan(-6);
			expect(r.maxYawRate).toBeLessThan(2.6);
			// Elle revient sur la chaussée, sans traverser jusqu'au mur d'en face.
			expect(r.xEnd).toBeLessThan(r.xAt - 0.5);
			expect(r.xEnd).toBeGreaterThan(-3);
		});

		test(`${p.id} : on frotte en braquant un peu vers le mur → faible perte de vitesse`, () => {
			const r = hit(p.id, 90, 3, 0.15, 2);
			console.log(`${p.id} frotte 90 km/h : vitesse ${((r.vEnd / r.vHit) * 100).toFixed(0)} % après 2 s, ${r.impacts} contacts, lacet max ${r.maxYawRate.toFixed(2)} rad/s`);
			expect(r.vEnd / r.vHit).toBeGreaterThan(0.88);
			expect(r.maxYawRate).toBeLessThan(2.6);
			expect(r.maxHeading).toBeLessThan(20);
		});

		test(`${p.id} : choc à 30° à 50 km/h → rebond modéré, cap réaligné, pas de toupie`, () => {
			const r = hit(p.id, 50, 30);
			console.log(`${p.id} 30° 50 km/h : impact ${r.maxImpact.toFixed(1)} m/s, vitesse gardée ${(r.keep * 100).toFixed(0)} %, cap après ${r.headingAfter.toFixed(1)}°, lacet max ${r.maxYawRate.toFixed(2)} rad/s`);
			expect(r.keep).toBeGreaterThan(0.6);
			expect(r.keep).toBeLessThan(0.97);
			expect(r.headingAfter).toBeLessThan(1);
			expect(r.headingAfter).toBeGreaterThan(-8);
			expect(r.maxYawRate).toBeLessThan(2.6);
		});

		test(`${p.id} : choc de face (85°) à 40 km/h → freine fort, jamais d'arrêt net, réaligné sans toupie`, () => {
			// Réalignement plafonné à 2,5 rad/s (pas violent) : ~85° demandent un peu moins d'une seconde.
			const r = hit(p.id, 40, 85, 0, 1.5, 1);
			console.log(`${p.id} de face 40 km/h : impact ${r.maxImpact.toFixed(1)} m/s, vitesse gardée ${(r.keep * 100).toFixed(0)} %, cap après ${r.headingAfter.toFixed(1)}°, lacet max ${r.maxYawRate.toFixed(2)} rad/s`);
			expect(r.keep).toBeLessThan(0.6);
			expect(r.keep).toBeGreaterThan(0.25);
			expect(r.maxYawRate).toBeLessThan(2.6);
			// Le cap revient le long du mur (pas plus loin) : ni toupie, ni demi-tour.
			expect(r.maxHeading).toBeLessThan(95);
			expect(Math.abs(r.headingAfter)).toBeLessThan(15);
		});
	}
});
