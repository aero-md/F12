import { describe, expect, test } from 'bun:test';
import { highBeam, LOW_CUTOFF_DEG, lowBeam, lowCutoffDeg, sampleBeam } from '../../src/night/beam';

describe('codes', () => {
	test('coupure horizontale à gauche, remontée de 15° à droite', () => {
		expect(lowCutoffDeg(-10)).toBe(LOW_CUTOFF_DEG);
		expect(lowCutoffDeg(0)).toBe(LOW_CUTOFF_DEG);
		expect(lowCutoffDeg(2)).toBeCloseTo(LOW_CUTOFF_DEG + 2 * Math.tan((15 * Math.PI) / 180), 6);
		expect(lowCutoffDeg(30)).toBeLessThan(1);
	});

	test('maximum juste sous la coupure, proche de 1', () => {
		let best = 0;
		for (let h = -10; h <= 10; h += 0.25) for (let v = -5; v <= 1; v += 0.05) best = Math.max(best, lowBeam(h, v));
		expect(best).toBeGreaterThan(0.85);
		expect(best).toBeLessThan(1.05);
		expect(lowBeam(1.5, -0.85)).toBeGreaterThan(0.85);
	});

	test('coupure nette : peu de lumière au-dessus à gauche', () => {
		const under = lowBeam(-3, -0.9);
		const over = lowBeam(-3, 0.3);
		expect(over / under).toBeLessThan(0.03);
	});

	test('la remontée éclaire plus haut à droite qu’à gauche', () => {
		expect(lowBeam(5, 0)).toBeGreaterThan(10 * lowBeam(-5, 0));
	});

	test('champ proche atténué, mais assez pour la route à 10 m', () => {
		const at = (d: number) => lowBeam(0, (-Math.atan(0.7 / d) * 180) / Math.PI);
		expect(at(50)).toBeGreaterThan(0.6);
		expect(at(10)).toBeLessThan(0.1);
		expect(at(10)).toBeGreaterThan(0.01);
		expect(at(3)).toBeLessThan(at(10));
	});

	test('étalement large vers le bas, pas à hauteur de coupure', () => {
		expect(lowBeam(30, -6)).toBeGreaterThan(0.2 * lowBeam(0, -6));
		expect(lowBeam(30, -0.9)).toBeLessThan(0.01);
	});

	test('jamais négatif ni NaN', () => {
		for (let h = -60; h <= 60; h += 3) for (let v = -60; v <= 60; v += 3) {
			const x = lowBeam(h, v);
			expect(Number.isFinite(x)).toBe(true);
			expect(x).toBeGreaterThanOrEqual(0);
		}
	});
});

describe('pleins phares', () => {
	const share = 0.4;
	const hb = highBeam(share);

	test('point chaud dans l’axe, au-dessus de la coupure des codes', () => {
		expect(hb(0, -0.35)).toBeGreaterThan(0.95);
		expect(hb(0, 0.5)).toBeGreaterThan(0.5);
		expect(hb(0, 0.5)).toBeGreaterThan(20 * lowBeam(0, 0.5));
	});

	test('garde au moins le champ proche des codes', () => {
		for (const v of [-2, -4, -8]) expect(hb(0, v)).toBeGreaterThanOrEqual(share * lowBeam(0, v));
	});
});

describe('échantillonnage', () => {
	test('grille : bas en ligne 0, droite en dernière colonne', () => {
		const w = 64;
		const h = 128;
		const a = 0.68;
		const s = sampleBeam(lowBeam, a, w, h);
		expect(s.length).toBe(w * h);
		const row = (v: number) => Math.round(((Math.tan((v * Math.PI) / 180) / Math.tan(a) + 1) / 2) * h - 0.5);
		const col = (hh: number) => Math.round(((Math.tan((hh * Math.PI) / 180) / Math.tan(a) + 1) / 2) * w - 0.5);
		// Sous l'axe (lignes basses) : éclairé ; au-dessus à gauche : sombre.
		expect(s[row(-1.5) * w + col(1)]).toBeGreaterThan(0.1);
		expect(s[row(3) * w + col(-5)]).toBeLessThan(0.02);
		// Remontée côté droit.
		expect(s[row(0.2) * w + col(6)]).toBeGreaterThan(s[row(0.2) * w + col(-6)] * 5);
	});
});
