import { describe, expect, test } from 'bun:test';
import { distanceKey, formatDistance, gearLabel, shareUrl, speedValue, tachMax } from '../../src/ui/format';

describe('formatage du HUD', () => {
	test('vitesse en km/h et mph, toujours positive', () => {
		expect(speedValue(10, 'kmh')).toBe(36);
		expect(speedValue(-10, 'kmh')).toBe(36);
		expect(speedValue(26.8224, 'mph')).toBe(60);
		expect(speedValue(0, 'mph')).toBe(0);
	});

	test('rapport', () => {
		expect(gearLabel(-1)).toBe('R');
		expect(gearLabel(0)).toBe('N');
		expect(gearLabel(1)).toBe('1');
		expect(gearLabel(4)).toBe('4');
		expect(gearLabel(5)).toBe('5');
		expect(gearLabel(6)).toBe('6');
	});

	test('distance à la française', () => {
		expect(formatDistance(0, 'kmh')).toBe('0 m');
		expect(formatDistance(647, 'kmh')).toBe('640 m');
		expect(formatDistance(12_449, 'kmh')).toBe('12,4 km');
		expect(formatDistance(132_900, 'kmh')).toBe('132 km');
		expect(formatDistance(1609.344 * 7.75, 'mph')).toBe('7,7 mi');
		expect(formatDistance(-5, 'kmh')).toBe('0 m');
	});

	test('la clé de distance change exactement quand le texte change', () => {
		for (const units of ['kmh', 'mph'] as const) {
			let prevKey = distanceKey(0, units);
			let prevText = formatDistance(0, units);
			for (let m = 0; m < 250_000; m += 7.3) {
				const k = distanceKey(m, units);
				const t = formatDistance(m, units);
				expect(k !== prevKey).toBe(t !== prevText);
				prevKey = k;
				prevText = t;
			}
		}
	});

	test('compte-tours : graduation haute au-dessus du rupteur', () => {
		expect(tachMax(8200)).toBe(9000);
		expect(tachMax(7000)).toBe(8000);
		expect(tachMax(7700)).toBe(9000);
		expect(tachMax(6800)).toBe(8000);
		expect(tachMax(9000)).toBe(10000);
	});

	test('lien de partage', () => {
		expect(shareUrl('https://f12.suns.red/nightroad/', 42)).toBe('https://f12.suns.red/nightroad/?seed=42');
		expect(shareUrl('https://f12.suns.red/nightroad/?seed=1&stub=car#x', 4294967295)).toBe(
			'https://f12.suns.red/nightroad/?seed=4294967295&stub=car',
		);
	});
});
