import { describe, expect, test } from 'bun:test';
import { DETAIL_SIZE as N, computeDetailPixels, detailPixels } from '../../src/world/textures';

describe('texture de détail', () => {
	const px = detailPixels();

	test('déterministe, mise en cache, assez rapide pour le démarrage', () => {
		const t0 = performance.now();
		const again = computeDetailPixels();
		const ms = performance.now() - t0;
		console.log(`computeDetailPixels : ${ms.toFixed(0)} ms`);
		expect(px.length).toBe(N * N * 4);
		expect(detailPixels()).toBe(px);
		expect(again).toEqual(px);
		expect(ms).toBeLessThan(600);
	});

	test('tuilable : le raccord n’est pas plus marqué que la pire paire de lignes intérieure', () => {
		for (let c = 0; c < 4; c++) {
			for (const axis of [0, 1]) {
				// Écart entre la ligne (ou colonne) a et a + 1, raccord compris (a = N - 1).
				const at = (a: number, i: number) => (axis ? a * N + i : i * N + a) * 4 + c;
				let worst = 0;
				let seam = 0;
				for (let a = 0; a < N; a++) {
					let d = 0;
					for (let i = 0; i < N; i++) d += Math.abs(px[at(a, i)] - px[at((a + 1) % N, i)]);
					if (a === N - 1) seam = d;
					else if (d > worst) worst = d;
				}
				expect(seam).toBeLessThanOrEqual(worst);
			}
		}
	});

	test('moyennes conformes aux constantes NR_R / NR_G des shaders', () => {
		const mean = [0, 0, 0, 0];
		for (let i = 0; i < N * N; i++) for (let c = 0; c < 4; c++) mean[c] += px[i * 4 + c];
		const m = mean.map((v) => v / (N * N) / 255);
		console.log(`moyennes R G B A : ${m.map((v) => v.toFixed(3)).join(' ')}`);
		expect(Math.abs(m[0] - 0.21)).toBeLessThan(0.03);
		expect(Math.abs(m[1] - 0.38)).toBeLessThan(0.03);
		// Fissures : rares (traits fins), taches : centrées.
		expect(m[2]).toBeLessThan(0.1);
		expect(Math.abs(m[3] - 0.5)).toBeLessThan(0.06);
	});
});
