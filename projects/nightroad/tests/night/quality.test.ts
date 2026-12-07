import { describe, expect, test } from 'bun:test';
import { bloomSizes, effectivePixelRatio, PRESETS } from '../../src/night/quality';

describe('préréglages', () => {
	test('montent en gamme de low à high', () => {
		expect(PRESETS.low.maxPixelRatio).toBeLessThanOrEqual(PRESETS.medium.maxPixelRatio);
		expect(PRESETS.medium.maxPixelRatio).toBeLessThanOrEqual(PRESETS.high.maxPixelRatio);
		expect(PRESETS.low.bloomMips).toBeLessThanOrEqual(PRESETS.medium.bloomMips);
		expect(PRESETS.low.fogDensity).toBeGreaterThan(PRESETS.high.fogDensity);
	});

	test('low reste léger pour le mobile, high seul porte des ombres', () => {
		expect(PRESETS.low.post).toBe(false);
		expect(PRESETS.low.shadows).toBe(false);
		expect(PRESETS.medium.shadows).toBe(false);
		expect(PRESETS.high.shadows).toBe(true);
	});

	test('le brouillard laisse la portée des phares (60 m) visible et noie 300 m', () => {
		for (const q of ['low', 'medium', 'high'] as const) {
			const f = (d: number) => 1 - Math.exp(-((PRESETS[q].fogDensity * d) ** 2));
			expect(f(60)).toBeLessThan(0.4);
			expect(f(300)).toBeGreaterThan(0.95);
		}
	});
});

describe('pixel ratio', () => {
	test('plafonné selon la qualité', () => {
		expect(effectivePixelRatio('low', 3)).toBe(PRESETS.low.maxPixelRatio);
		expect(effectivePixelRatio('high', 3)).toBe(PRESETS.high.maxPixelRatio);
		expect(effectivePixelRatio('high', 1)).toBe(1);
	});
	test('valeurs absurdes', () => {
		expect(effectivePixelRatio('medium', 0)).toBe(1);
		expect(effectivePixelRatio('medium', Number.NaN)).toBe(1);
		expect(effectivePixelRatio('medium', 0.3)).toBe(0.5);
	});
});

describe('tailles du bloom', () => {
	test('moitié puis divisions par 2, jamais sous 1 px', () => {
		expect(bloomSizes(1920, 1080, 3)).toEqual([
			[960, 540],
			[480, 270],
			[240, 135],
		]);
		const tiny = bloomSizes(3, 2, 4);
		for (const [w, h] of tiny) {
			expect(w).toBeGreaterThanOrEqual(1);
			expect(h).toBeGreaterThanOrEqual(1);
		}
	});
});
