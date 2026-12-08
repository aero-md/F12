import { describe, expect, test } from 'bun:test';
import {
	Engine,
	Transmission,
	desiredGear,
	downshiftRpm,
	overallRatio,
	speedAtRpm,
	torqueAt,
	upshiftRpm,
	wheelRpm,
} from '../../src/car/drivetrain';
import { BMW, CIVIC, PORSCHE, PROFILES } from '../../src/car/profiles';

const ALL = Object.values(PROFILES);
const ch = (nm: number, rpm: number) => ((nm * rpm) / 9549) * 1.36;

describe('specs par voiture', () => {
	test('Civic EK9 : B16B VTEC, 5 rapports, ~185 ch', () => {
		expect(CIVIC.specs.vtecRpm).toBe(5800);
		expect(CIVIC.specs.redlineRpm).toBeGreaterThanOrEqual(8400);
		expect(CIVIC.specs.redlineRpm).toBeLessThanOrEqual(9000);
		expect(CIVIC.specs.gearCount).toBe(5);
		expect(ch(torqueAt(CIVIC.power, 8200), 8200)).toBeGreaterThan(175);
		expect(ch(torqueAt(CIVIC.power, 8200), 8200)).toBeLessThan(195);
		expect(torqueAt(CIVIC.power, 5900)).toBeGreaterThan(torqueAt(CIVIC.power, 5600));
	});

	test('BMW M3 E36 : S50 sans VTEC, 6 rapports, ~320 ch, rupteur ~7 600', () => {
		expect(BMW.specs.vtecRpm).toBeNull();
		expect(BMW.specs.gearCount).toBe(6);
		expect(BMW.specs.redlineRpm).toBe(7600);
		expect(ch(torqueAt(BMW.power, 7400), 7400)).toBeGreaterThan(300);
		expect(ch(torqueAt(BMW.power, 7400), 7400)).toBeLessThan(340);
	});

	test('Porsche 964 Turbo : sans VTEC, 5 rapports, ~360 ch, rupteur ~6 800', () => {
		expect(PORSCHE.specs.vtecRpm).toBeNull();
		expect(PORSCHE.specs.gearCount).toBe(5);
		expect(PORSCHE.specs.redlineRpm).toBe(6800);
		expect(ch(torqueAt(PORSCHE.power, 5500), 5500)).toBeGreaterThan(340);
		expect(ch(torqueAt(PORSCHE.power, 5500), 5500)).toBeLessThan(380);
	});

	test('architecture moteur pour le son : 4 en ligne, 6 en ligne, flat-6 turbo', () => {
		expect([CIVIC.specs.cylinders, CIVIC.specs.layout, CIVIC.specs.turbo]).toEqual([4, 'inline', false]);
		expect([BMW.specs.cylinders, BMW.specs.layout, BMW.specs.turbo]).toEqual([6, 'inline', false]);
		expect([PORSCHE.specs.cylinders, PORSCHE.specs.layout, PORSCHE.specs.turbo]).toEqual([6, 'flat', true]);
	});

	for (const p of ALL) {
		test(`${p.id} : rapports décroissants, wheelRpm et speedAtRpm inverses`, () => {
			for (let g = 1; g < p.specs.gearCount; g++) expect(overallRatio(p.power, g)).toBeGreaterThan(overallRatio(p.power, g + 1));
			for (const g of [-1, 1, p.specs.gearCount]) expect(wheelRpm(p.power, speedAtRpm(p.power, 5000, g), g)).toBeCloseTo(5000, 6);
			// Le dernier rapport n'atteint pas le rupteur à la vitesse de pointe annoncée.
			expect(speedAtRpm(p.power, p.power.redline, p.specs.gearCount)).toBeGreaterThan(p.specs.topSpeed);
		});
	}
});

describe('passages automatiques', () => {
	for (const p of ALL) {
		test(`${p.id} : pas de pompage, une montée ne redéclenche jamais une descente`, () => {
			for (let load = 0; load <= 1.0001; load += 0.05) {
				for (let g = 1; g < p.specs.gearCount; g++) {
					const after = upshiftRpm(p.power, load) * (overallRatio(p.power, g + 1) / overallRatio(p.power, g));
					expect(after).toBeGreaterThan(downshiftRpm(p.power, load));
				}
			}
			// Pied au plancher : montée près du rupteur.
			expect(upshiftRpm(p.power, 1)).toBeGreaterThan(p.power.redline - 500);
			expect(upshiftRpm(p.power, 1)).toBeLessThan(p.power.redline);
		});

		test(`${p.id} : la boîte enchaîne tous les rapports en accélération, redescend en décélérant`, () => {
			const t = new Transmission(p.power);
			const seen: number[] = [];
			const vmax = speedAtRpm(p.power, p.power.redline, p.specs.gearCount) * 0.95;
			for (let v = 0; v < vmax; v += 0.05) {
				for (let i = 0; i < 2; i++) t.update(1 / 120, v, 1, 0);
				if (seen[seen.length - 1] !== t.gear) seen.push(t.gear);
			}
			expect(seen).toEqual(Array.from({ length: p.specs.gearCount }, (_, i) => i + 1));
			let last = t.gear;
			for (let v = vmax; v > 0; v -= 0.02) {
				t.update(1 / 60, v, 0, 0.3);
				expect(t.gear).toBeLessThanOrEqual(last);
				last = t.gear;
			}
			expect(t.gear).toBe(1);
		});
	}

	test('kickdown franc, mais pas sur un tapotement (Civic, 100 km/h en 5e)', () => {
		const t = new Transmission(CIVIC.power);
		const v = 100 / 3.6;
		for (let i = 0; i < 600; i++) t.update(1 / 60, v, 0.15, 0);
		expect(t.gear).toBe(5);
		for (let k = 0; k < 6; k++) {
			for (let i = 0; i < 9; i++) t.update(1 / 60, v, 1, 0);
			for (let i = 0; i < 30; i++) t.update(1 / 60, v, 0, 0);
			expect(t.gear).toBe(5);
		}
		for (let i = 0; i < 60; i++) t.update(1 / 60, v, 1, 0);
		expect(t.gear).toBeLessThan(5);
		expect(desiredGear(CIVIC.power, 5, v, 1)).toBe(4);
	});

	test('croisière à coups d’accélérateur (clavier) : la boîte monte, le moteur ne hurle pas', () => {
		for (const p of ALL) {
			const t = new Transmission(p.power);
			const v = 58 / 3.6;
			for (let k = 0; k < 20; k++) {
				for (let i = 0; i < 12; i++) t.update(1 / 60, v, 1, 0);
				for (let i = 0; i < 24; i++) t.update(1 / 60, v, 0, 0);
			}
			expect(t.gear).toBeGreaterThanOrEqual(2);
			expect(wheelRpm(p.power, v, t.gear)).toBeLessThan(0.6 * p.power.redline);
		}
	});

	test('marche arrière : frein maintenu à l’arrêt, retour en D à l’accélérateur', () => {
		const t = new Transmission(CIVIC.power);
		for (let i = 0; i < 6; i++) t.update(0.1, 0, 0, 1);
		expect(t.gear).toBe(-1);
		t.update(0.1, -3, 1, 0);
		expect(t.gear).toBe(-1);
		t.update(0.1, -0.2, 1, 0);
		expect(t.gear).toBe(1);
		const t2 = new Transmission(CIVIC.power);
		for (let i = 0; i < 20; i++) t2.update(0.1, 5, 0, 1);
		expect(t2.gear).toBeGreaterThan(0);
	});

	test('changement de voiture à chaud : rapport ramené dans les bornes', () => {
		const t = new Transmission(BMW.power);
		const v = speedAtRpm(BMW.power, 7000, 6) * 0.95;
		for (let x = 0; x < v; x += 0.05) t.update(1 / 120, x, 1, 0);
		expect(t.gear).toBe(6);
		t.setPowertrain(CIVIC.power);
		expect(t.gear).toBe(5);
		t.update(1 / 60, v, 1, 0);
		expect(t.gear).toBeLessThanOrEqual(5);
	});
});

describe('moteur', () => {
	for (const p of ALL) {
		test(`${p.id} : ralenti, calage du convertisseur, limiteur`, () => {
			const e = new Engine(p.power);
			for (let i = 0; i < 200; i++) e.update(1 / 60, 0, 0, false);
			expect(e.rpm).toBeCloseTo(p.power.idle, 0);
			for (let i = 0; i < 200; i++) e.update(1 / 60, 0, 1, false);
			expect(Math.abs(e.rpm - p.power.stall)).toBeLessThan(50);
			expect(e.torque(1, 0)).toBeGreaterThan(torqueAt(p.power, e.rpm) * 1.5);
			let max = 0;
			let cut = false;
			for (let i = 0; i < 300; i++) {
				e.update(1 / 60, p.power.redline + 1500, 1, false);
				max = Math.max(max, e.rpm);
				cut ||= e.cut;
			}
			expect(cut).toBe(true);
			expect(max).toBeLessThan(p.power.redline + 200);
		});
	}
});
