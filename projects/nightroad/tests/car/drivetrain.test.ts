import { describe, expect, test } from 'bun:test';
import {
	ENGINE,
	Engine,
	GEARBOX,
	SPECS,
	Transmission,
	desiredGear,
	downshiftRpm,
	overallRatio,
	speedAtRpm,
	torqueAt,
	upshiftRpm,
	wheelRpm,
} from '../../src/car/drivetrain';

describe('specs', () => {
	test('régimes et rapports du B16 / boîte 4', () => {
		expect(SPECS.idleRpm).toBe(800);
		expect(SPECS.vtecRpm).toBe(5600);
		expect(SPECS.redlineRpm).toBe(8200);
		expect(SPECS.gearCount).toBe(4);
		expect(SPECS.topSpeed * 3.6).toBeGreaterThan(190);
		expect(SPECS.topSpeed * 3.6).toBeLessThan(210);
	});

	test('rapports décroissants, 4e au rupteur au-delà de la vitesse de pointe', () => {
		for (let g = 1; g < 4; g++) expect(overallRatio(g)).toBeGreaterThan(overallRatio(g + 1));
		expect(speedAtRpm(ENGINE.redline, 4)).toBeGreaterThan(SPECS.topSpeed);
		expect(overallRatio(0)).toBe(0);
		expect(overallRatio(-1)).toBeGreaterThan(overallRatio(1) * 0.8);
	});

	test('wheelRpm et speedAtRpm sont inverses', () => {
		for (const g of [-1, 1, 2, 3, 4]) expect(wheelRpm(speedAtRpm(5000, g), g)).toBeCloseTo(5000, 6);
	});

	test('courbe de couple : ~160 ch vers 7 600 tr/min, sursaut VTEC', () => {
		const kw = (torqueAt(7600) * 7600) / 9549;
		expect(kw * 1.36).toBeGreaterThan(150);
		expect(kw * 1.36).toBeLessThan(170);
		expect(torqueAt(ENGINE.vtec + 100)).toBeGreaterThan(torqueAt(ENGINE.vtec - 300));
		expect(torqueAt(9000)).toBeLessThan(torqueAt(7000));
	});
});

describe('passages automatiques', () => {
	test('pas de pompage : une montée ne redéclenche jamais une descente', () => {
		for (let load = 0; load <= 1.0001; load += 0.05) {
			for (let g = 1; g < 4; g++) {
				const after = upshiftRpm(load) * (overallRatio(g + 1) / overallRatio(g));
				expect(after).toBeGreaterThan(downshiftRpm(load));
			}
		}
	});

	test('pied au plancher : montée près du rupteur', () => {
		expect(upshiftRpm(1)).toBeGreaterThan(7500);
		expect(upshiftRpm(1)).toBeLessThan(ENGINE.redline);
		const v = speedAtRpm(upshiftRpm(1) + 50, 1);
		expect(desiredGear(1, v, 1)).toBe(2);
		expect(desiredGear(1, speedAtRpm(upshiftRpm(1) - 200, 1), 1)).toBe(1);
	});

	test('pied léger : montée tôt', () => {
		expect(desiredGear(1, speedAtRpm(3600, 1), 0.2)).toBe(2);
		expect(desiredGear(2, speedAtRpm(3600, 2), 0.2)).toBe(3);
	});

	test('kickdown à 80 km/h en 4e', () => {
		expect(desiredGear(4, 80 / 3.6, 1)).toBe(3);
	});

	test('la boîte enchaîne 1 → 4 en accélération et redescend en décélérant', () => {
		const t = new Transmission();
		const seen: number[] = [];
		for (let v = 0; v < 55; v += 0.05) {
			for (let i = 0; i < 2; i++) t.update(1 / 120, v, 1, 0);
			if (seen[seen.length - 1] !== t.gear) seen.push(t.gear);
		}
		expect(seen).toEqual([1, 2, 3, 4]);
		const down: number[] = [];
		for (let v = 55; v > 0; v -= 0.02) {
			t.update(1 / 60, v, 0, 0.3);
			if (down[down.length - 1] !== t.gear) down.push(t.gear);
		}
		expect(down).toEqual([4, 3, 2, 1]);
	});

	test('au freinage : rétrogradages audibles, jamais de montée', () => {
		const t = new Transmission();
		for (let v = 0; v < 30; v += 0.05) t.update(1 / 60, v, 1, 0);
		const gears: number[] = [t.gear];
		let minRpm = Infinity;
		for (let v = 30; v > 0; v -= 8 / 60) {
			t.update(1 / 60, v, 0, 1);
			if (t.gear > gears[gears.length - 1]) throw new Error('montée au freinage');
			if (t.gear !== gears[gears.length - 1]) gears.push(t.gear);
			if (v > 6) minRpm = Math.min(minRpm, wheelRpm(v, t.gear));
		}
		expect(gears[gears.length - 1]).toBe(1);
		expect(gears.length).toBeGreaterThan(2);
		expect(minRpm).toBeGreaterThan(1800);
	});

	test('clavier : un tapotement d’accélérateur ne rétrograde pas, un appui franc oui', () => {
		const t = new Transmission();
		const v = 100 / 3.6;
		for (let i = 0; i < 600; i++) t.update(1 / 60, v, 0.15, 0);
		expect(t.gear).toBe(4);
		for (let k = 0; k < 6; k++) {
			for (let i = 0; i < 9; i++) t.update(1 / 60, v, 1, 0);
			for (let i = 0; i < 30; i++) t.update(1 / 60, v, 0, 0);
			expect(t.gear).toBe(4);
		}
		for (let i = 0; i < 60; i++) t.update(1 / 60, v, 1, 0);
		expect(t.gear).toBeLessThan(4);
	});

	test('croisière à coups d’accélérateur (clavier) : la boîte monte, le moteur ne hurle pas', () => {
		const t = new Transmission();
		const v = 58 / 3.6;
		for (let k = 0; k < 20; k++) {
			for (let i = 0; i < 12; i++) t.update(1 / 60, v, 1, 0);
			for (let i = 0; i < 24; i++) t.update(1 / 60, v, 0, 0);
		}
		expect(t.gear).toBeGreaterThanOrEqual(2);
		expect(wheelRpm(v, t.gear)).toBeLessThan(4500);
	});

	test('marche arrière : frein maintenu à l’arrêt, retour en D à l’accélérateur', () => {
		const t = new Transmission();
		t.update(0.1, 0, 0, 1);
		expect(t.gear).toBe(1);
		for (let i = 0; i < 5; i++) t.update(0.1, 0, 0, 1);
		expect(t.gear).toBe(-1);
		t.update(0.1, -3, 1, 0);
		expect(t.gear).toBe(-1); // on recule encore : l'accélérateur freine d'abord
		t.update(0.1, -0.2, 1, 0);
		expect(t.gear).toBe(1);
	});

	test('pas de marche arrière en roulant', () => {
		const t = new Transmission();
		for (let i = 0; i < 20; i++) t.update(0.1, 5, 0, 1);
		expect(t.gear).toBeGreaterThan(0);
	});
});

describe('moteur', () => {
	test('ralenti à l’arrêt, calage du convertisseur pied au plancher', () => {
		const e = new Engine();
		for (let i = 0; i < 200; i++) e.update(1 / 60, 0, 0, false);
		expect(e.rpm).toBeCloseTo(ENGINE.idle, 0);
		for (let i = 0; i < 200; i++) e.update(1 / 60, 0, 1, false);
		expect(e.rpm).toBeGreaterThan(ENGINE.stall - 50);
		expect(e.rpm).toBeLessThan(ENGINE.stall + 50);
		expect(e.torque(1, 0)).toBeGreaterThan(torqueAt(e.rpm) * 1.5);
	});

	test('limiteur : coupe au rupteur, jamais au-delà', () => {
		const e = new Engine();
		let max = 0;
		let cut = false;
		for (let i = 0; i < 300; i++) {
			e.update(1 / 60, 9500, 1, false);
			max = Math.max(max, e.rpm);
			cut ||= e.cut;
		}
		expect(cut).toBe(true);
		expect(max).toBeLessThan(ENGINE.redline + 200);
		expect(e.torque(1, 9000)).toBe(0);
	});

	test('passage de rapport : le régime chute vite mais sans saut', () => {
		const e = new Engine();
		for (let i = 0; i < 120; i++) e.update(1 / 60, 7900, 1, false);
		const before = e.rpm;
		e.update(1 / 60, 7900 * (GEARBOX.ratios[1] / GEARBOX.ratios[0]), 1, true);
		expect(e.rpm).toBeLessThan(before);
		expect(before - e.rpm).toBeLessThan(1500);
		for (let i = 0; i < 20; i++) e.update(1 / 60, 7900 * (GEARBOX.ratios[1] / GEARBOX.ratios[0]), 1, true);
		expect(e.rpm).toBeLessThan(5200);
	});
});
