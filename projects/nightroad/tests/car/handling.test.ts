// Tenue de route arcade : rayon de braquage, glisse au freinage d'entrée de virage et personnalité
// par transmission, ABS dirigeable, roulis et tangage, stabilité.
import { describe, expect, test } from 'bun:test';
import type { CarPhysics } from '../../src/car/dynamics';
import { BMW, CIVIC, PORSCHE, PROFILES, type CarProfile } from '../../src/car/profiles';
import { DT, beta, deg, input, openWorld, run, spawn, toSpeed } from './helpers';

const ALL = Object.values(PROFILES);

/**
 * Rayon effectif de l'ancien modèle (avant ce lot) à pleine butée : accroche plafonnée à 0,95 g et
 * braquage qui chutait vite avec la vitesse → 20,7 m à 50 km/h, 67,1 m à 90 km/h.
 */
const OLD_RADIUS: Record<number, number> = { 50: 20.7, 90: 67.1 };

/** Rayon de la trajectoire (pas du cap) à pleine butée, vitesse tenue. */
function radius(p: CarProfile, kmh: number) {
	const world = openWorld();
	const { car } = spawn(p, world);
	const v = kmh / 3.6;
	toSpeed(car, world, v);
	let sumW = 0;
	let sumV = 0;
	let prevAng = Math.atan2(car.vx, car.vz);
	let minV = Infinity;
	run(car, world, 4, () => input(car.speed < v ? 0.8 : 0, car.speed > v + 1 ? 0.2 : 0, 1), (t) => {
		const ang = Math.atan2(car.vx, car.vz);
		let d = ang - prevAng;
		d -= Math.round(d / (2 * Math.PI)) * 2 * Math.PI;
		prevAng = ang;
		if (t > 1.5) {
			sumW += Math.abs(d) / DT;
			sumV += Math.hypot(car.vx, car.vz);
			minV = Math.min(minV, car.speed);
		}
	});
	return { r: sumV / sumW, minV: minV * 3.6, roll: Math.abs(car.roll) };
}

describe('rayon de braquage', () => {
	for (const p of ALL) {
		test(`${p.id} : plus serré qu'avant à 50 et 90 km/h, vitesse tenue`, () => {
			for (const kmh of [50, 90]) {
				const { r, minV, roll } = radius(p, kmh);
				const gain = 1 - r / OLD_RADIUS[kmh];
				console.log(`${p.id} ${kmh} km/h : rayon ${r.toFixed(1)} m (avant ${OLD_RADIUS[kmh]} m, −${(gain * 100).toFixed(0)} %), roulis ${deg(roll).toFixed(1)}°`);
				expect(r).toBeLessThan(OLD_RADIUS[kmh] * 0.7);
				expect(minV).toBeGreaterThan(kmh * 0.9);
				// Moins de roulis : l'ancien modèle penchait de ~2,4° à 0,95 g.
				expect(deg(roll)).toBeLessThan(1.8);
			}
			// Une épingle de 12 m se prend vers 45-50 km/h.
			expect(radius(p, 46).r).toBeLessThan(12);
		});
	}
});

/** Freinage d'entrée de virage à 80 km/h, puis `after` (gaz ou lever de pied) en tenant le volant. */
function trailBrake(p: CarProfile, after: 'gaz' | 'lever') {
	const world = openWorld();
	const { car } = spawn(p, world);
	toSpeed(car, world, 80 / 3.6);
	const b: number[] = [];
	run(
		car,
		world,
		4,
		(t) => (t < 0.45 ? input(0, 0.8, t > 0.15 ? 1 : 0) : t < 1 ? input(0, 0, 1) : input(after === 'gaz' ? 1 : 0, 0, 0.6)),
		() => b.push(Math.abs(beta(car))),
	);
	const at = (t: number) => b[Math.round(t / DT)];
	const mean = (t0: number, t1: number) => {
		let s = 0;
		let n = 0;
		for (let i = Math.round(t0 / DT); i < Math.round(t1 / DT); i++) {
			s += b[i];
			n++;
		}
		return s / n;
	};
	const firstAbove = (x: number) => b.findIndex((v) => v > x) * DT;
	/** Temps entre la reprise (t = 1 s) et le retour sous 3°. */
	const settle = () => {
		for (let i = Math.round(1 / DT); i < b.length; i++) if (b[i] < (3 * Math.PI) / 180) return i * DT - 1;
		return Infinity;
	};
	let peak = 0;
	for (let i = 0; i < Math.round(1 / DT); i++) peak = Math.max(peak, b[i]);
	return { car, peak, at, mean, firstAbove, settle, max: Math.max(...b) };
}

describe('glisse au freinage d’entrée de virage', () => {
	for (const p of ALL) {
		test(`${p.id} : coup de frein puis braquage → léger drift de 10 à 25°`, () => {
			const r = trailBrake(p, 'lever');
			console.log(`${p.id} : dérive d'entrée ${deg(r.peak).toFixed(1)}°, 10° atteints à ${r.firstAbove((10 * Math.PI) / 180).toFixed(2)} s`);
			expect(deg(r.peak)).toBeGreaterThan(10);
			expect(deg(r.peak)).toBeLessThan(26);
		});
	}

	test('Civic (FF) : les gaz remettent droite, lever le pied fait encore pivoter', () => {
		const gas = trailBrake(CIVIC, 'gaz');
		const lift = trailBrake(CIVIC, 'lever');
		console.log(`civic : dérive à t+0,5 s gaz ${deg(gas.at(1.5)).toFixed(1)}° / lever ${deg(lift.at(1.5)).toFixed(1)}°`);
		expect(gas.at(1.5)).toBeLessThan(lift.at(1.5) * 0.5);
		expect(deg(gas.at(1.5))).toBeLessThan(8);
		expect(deg(lift.at(1.5))).toBeGreaterThan(12);
	});

	for (const p of [BMW, PORSCHE]) {
		test(`${p.id} (${p.handling.drive}) : les gaz entretiennent le drift, lever le pied le referme`, () => {
			const gas = trailBrake(p, 'gaz');
			const lift = trailBrake(p, 'lever');
			console.log(`${p.id} : dérive moyenne 1,75-3 s gaz ${deg(gas.mean(1.75, 3)).toFixed(1)}° / lever ${deg(lift.mean(1.75, 3)).toFixed(1)}°, max ${deg(gas.max).toFixed(1)}°`);
			expect(gas.mean(1.75, 3)).toBeGreaterThan(lift.mean(1.75, 3) * 2);
			expect(deg(gas.mean(1.75, 3))).toBeGreaterThan(15);
			// Tenu, pas de tête-à-queue.
			expect(deg(gas.max)).toBeLessThan(42);
			expect(lift.settle()).toBeLessThan(2.5);
		});
	}

	test('Porsche (RR) : décroche plus tard, se rattrape plus lentement que la BMW (pendule)', () => {
		const b = trailBrake(BMW, 'lever');
		const p = trailBrake(PORSCHE, 'lever');
		const ten = (10 * Math.PI) / 180;
		console.log(`10° : BMW ${b.firstAbove(ten).toFixed(2)} s / Porsche ${p.firstAbove(ten).toFixed(2)} s ; rattrapage BMW ${b.settle().toFixed(2)} s / Porsche ${p.settle().toFixed(2)} s`);
		expect(p.firstAbove(ten)).toBeGreaterThan(b.firstAbove(ten) + 0.05);
		expect(p.settle()).toBeGreaterThan(b.settle() + 0.2);
	});

	test('contrôlable en contre-braquant : on tient l’angle aux gaz, on referme en levant le pied', () => {
		for (const p of ALL) {
			for (const thr of [0, 0.6]) {
				const world = openWorld();
				const { car } = spawn(p, world);
				toSpeed(car, world, 80 / 3.6);
				let bmax = 0;
				run(car, world, 1, (t) => (t < 0.45 ? input(0, 0.8, t > 0.15 ? 1 : 0) : input(0, 0, 1)), () => (bmax = Math.max(bmax, Math.abs(beta(car)))));
				let end = 0;
				let peak = 0;
				run(car, world, 1.5, input(thr, 0, -0.4), () => {
					end = Math.abs(beta(car));
					peak = Math.max(peak, end);
				});
				if (thr === 0) expect(end).toBeLessThan(bmax * 0.5);
				expect(deg(peak)).toBeLessThan(40);
			}
		}
	});
});

/**
 * Depuis un drift de 20° (frein à main et plein braquage à droite), sans gaz : volant relâché
 * (`counter` = 0) ou contre-braqué à moitié (0,5). Temps de retour sous 5° et dépassement de
 * l'autre côté.
 */
function recover(p: CarProfile, counter: number, kmh: number) {
	const world = openWorld();
	const { car } = spawn(p, world);
	toSpeed(car, world, kmh / 3.6);
	let n = 0;
	while (Math.abs(beta(car)) < (20 * Math.PI) / 180 && n++ < 240) car.update(DT, input(0, 0, 1, true), world);
	const side = Math.sign(beta(car));
	let t5 = Infinity;
	let over = 0;
	for (let i = 0; i < Math.round(3 / DT); i++) {
		car.update(DT, input(0, 0, -counter), world);
		const b = deg(beta(car)) * side;
		if (t5 === Infinity && Math.abs(b) < 5) t5 = (i + 1) * DT;
		if (t5 !== Infinity) over = Math.max(over, -b);
	}
	return { t5, over };
}

describe('rattrapage de drift assisté', () => {
	// Civic la plus facile, BMW intermédiaire, Porsche plus lente (pendule) mais rattrapable.
	const LIMIT: Record<string, number> = { civic: 0.6, bmw: 0.9, porsche: 1.3 };
	for (const p of ALL) {
		test(`${p.id} : depuis 20°, volant relâché ou contre-braqué à moitié, droite en < ${LIMIT[p.id]} s sans repartir`, () => {
			for (const kmh of [50, 80, 120, 160]) {
				for (const counter of [0, 0.5]) {
					const r = recover(p, counter, kmh);
					if (kmh === 80) console.log(`${p.id} ${counter ? 'contre-braqué' : 'relâché'} (80 km/h) : < 5° en ${r.t5.toFixed(2)} s, dépassement ${r.over.toFixed(1)}°`);
					expect(r.t5).toBeLessThan(LIMIT[p.id]);
					expect(r.over).toBeLessThan(3);
				}
			}
		});
	}

	test('personnalités : la Civic se rattrape plus vite que la BMW, la BMW que la Porsche', () => {
		const t = (p: CarProfile) => recover(p, 0, 80).t5;
		expect(t(CIVIC)).toBeLessThan(t(BMW));
		expect(t(BMW)).toBeLessThan(t(PORSCHE));
	});
});

describe('ABS et stabilité', () => {
	for (const p of ALL) {
		test(`${p.id} : freinage d'urgence en braquant, la voiture tourne encore`, () => {
			const world = openWorld();
			const { car } = spawn(p, world);
			toSpeed(car, world, 100 / 3.6);
			const yaw0 = car.yaw;
			let maxTurn = 0;
			let n = 0;
			while (car.speed > 1 && n++ < 600) {
				car.update(DT, input(0, 1, 0.5), world);
				maxTurn = Math.max(maxTurn, Math.abs(car.turn));
			}
			expect(maxTurn).toBeGreaterThan(0.3);
			expect(deg(Math.abs(car.yaw - yaw0))).toBeGreaterThan(15);
		});

		test(`${p.id} : stable à toutes les vitesses, plein braquage et frein à main, jamais de tête-à-queue`, () => {
			for (const kmh of [30, 60, 100, 150, 200]) {
				for (const hb of [false, true]) {
					const world = openWorld();
					const { car } = spawn(p, world);
					toSpeed(car, world, kmh / 3.6);
					let maxB = 0;
					let maxRoll = 0;
					run(car, world, 4, input(0.5, 0, 1, hb), () => {
						if (car.speed > 3) maxB = Math.max(maxB, Math.abs(beta(car)));
						maxRoll = Math.max(maxRoll, Math.abs(car.roll));
					});
					expect(Number.isFinite(car.px + car.pz + car.py)).toBe(true);
					expect(deg(maxB)).toBeLessThan(50);
					expect(deg(maxRoll)).toBeLessThan(3.5);
					expect(car.airborne).toBe(false);
				}
			}
		});
	}
});

export type { CarPhysics };
