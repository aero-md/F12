import { describe, expect, test } from 'bun:test';
import { CAR_MODELS } from '../../src/core/cars';
import { carOptions, creditEntries, safeHref } from '../../src/ui/credits';

describe('voitures et crédits', () => {
	test('liens : http(s) seulement', () => {
		expect(safeHref('https://www.thingiverse.com/thing:5101050')).toBe('https://www.thingiverse.com/thing:5101050');
		expect(safeHref('http://example.org/x')).toBe('http://example.org/x');
		expect(safeHref('javascript:alert(1)')).toBeNull();
		expect(safeHref('/relatif')).toBeNull();
		expect(safeHref('')).toBeNull();
	});

	test('une option par modèle, dans l’ordre du catalogue', () => {
		const opts = carOptions(CAR_MODELS);
		expect(opts.map(([id]) => id)).toEqual(CAR_MODELS.map((m) => m.id));
		expect(opts.map(([, label]) => label)).toEqual(CAR_MODELS.map((m) => m.label));
	});

	test('chaque modèle a un crédit CC BY complet (titre, auteur, source, licence, modifications)', () => {
		const entries = creditEntries(CAR_MODELS);
		expect(entries.length).toBe(CAR_MODELS.length);
		for (const [i, e] of entries.entries()) {
			const c = CAR_MODELS[i].credit;
			expect(e.title).toBe(c.title);
			expect(e.author).toBe(c.author);
			expect(e.license).toBe(c.license);
			expect(e.changes).toBe(c.changes);
			expect(e.title.length).toBeGreaterThan(0);
			expect(e.author.length).toBeGreaterThan(0);
			expect(e.changes.length).toBeGreaterThan(0);
			expect(e.href).not.toBeNull();
			expect(e.licenseHref).not.toBeNull();
		}
	});
});
