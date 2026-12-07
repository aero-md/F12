import { describe, expect, test } from 'bun:test';
import { newRoadFrame } from '../../src/core/util';
import { CS, DS, PRE, Track } from '../../src/world/track';

const SEEDS = [1, 123, 777, 4242, 99991, 0xdeadbeef, 31337, 2026];
const LEN = 40_000;

/** Plus petite distance entre deux points du tracé dont les abscisses diffèrent d'au moins `gap`. */
function minDistance(tr: Track, gap: number, from = 0): { d: number; s1: number; s2: number } {
	const step = CS; // 8 m
	const i0 = Math.ceil((from + PRE) / DS / step) * step;
	const cell = 100;
	const grid = new Map<string, number[]>();
	let best = { d: Infinity, s1: 0, s2: 0 };
	const R = 400;
	const reach = Math.ceil(R / cell);
	for (let i = i0; i < tr.n; i += step) {
		const x = tr.x[i];
		const z = tr.z[i];
		const s = -PRE + i * DS;
		const cx = Math.floor(x / cell);
		const cz = Math.floor(z / cell);
		for (let ix = cx - reach; ix <= cx + reach; ix++) {
			for (let iz = cz - reach; iz <= cz + reach; iz++) {
				const l = grid.get(`${ix},${iz}`);
				if (!l) continue;
				for (const k of l) {
					const s2 = -PRE + k * DS;
					if (s - s2 < gap) continue;
					const d = Math.hypot(tr.x[k] - x, tr.z[k] - z);
					if (d < best.d) best = { d, s1: s2, s2: s };
				}
			}
		}
		const key = `${cx},${cz}`;
		const l = grid.get(key);
		if (l) l.push(i);
		else grid.set(key, [i]);
	}
	return best;
}

describe('tracé', () => {
	test('déterministe, y compris après coup', () => {
		const a = new Track(123);
		const b = new Track(123);
		a.ensure(5000);
		const fa = newRoadFrame();
		const fb = newRoadFrame();
		for (const s of [0, 10, 333.3, 1234.5, 4999]) {
			a.frame(s, fa);
			b.frame(s, fb); // b est étendu à la demande, dans un autre ordre
			expect(fb.position.distanceTo(fa.position)).toBeLessThan(1e-9);
			expect(fb.width).toBe(fa.width);
		}
		const c = new Track(124);
		c.frame(1000, fb);
		a.frame(1000, fa);
		expect(fb.position.distanceTo(fa.position)).toBeGreaterThan(1);
	});

	test('repère orthonormé, pentes, dévers, largeur', () => {
		for (const seed of SEEDS.slice(0, 4)) {
			const tr = new Track(seed);
			tr.ensure(LEN);
			const f = newRoadFrame();
			let maxG = 0;
			let maxB = 0;
			for (let s = 0; s < LEN; s += 3.7) {
				tr.frame(s, f);
				expect(Math.abs(f.tangent.length() - 1)).toBeLessThan(1e-9);
				expect(Math.abs(f.up.dot(f.tangent))).toBeLessThan(1e-9);
				expect(Math.abs(f.right.dot(f.up))).toBeLessThan(1e-9);
				expect(f.width).toBeGreaterThanOrEqual(5);
				expect(f.width).toBeLessThanOrEqual(6);
				maxG = Math.max(maxG, Math.abs(tr.eg));
				maxB = Math.max(maxB, Math.abs(tr.eb));
			}
			expect(maxG).toBeLessThanOrEqual(0.1);
			expect(maxB).toBeLessThanOrEqual(0.05);
		}
	});

	test('rayons : 25 à 200 m, épingles de 12 à 15 m', () => {
		for (const seed of SEEDS) {
			const tr = new Track(seed);
			tr.ensure(LEN);
			let minR = Infinity;
			for (let i = 0; i < tr.n; i++) if (tr.k[i] !== 0) minR = Math.min(minR, 1 / Math.abs(tr.k[i]));
			expect(minR).toBeGreaterThanOrEqual(12 - 1e-6);
			for (const h of tr.hairpins) {
				expect(h.radius).toBeGreaterThanOrEqual(12);
				expect(h.radius).toBeLessThanOrEqual(15);
			}
			// rares, mais présentes
			expect(tr.hairpins.length).toBeGreaterThan(3);
			expect(tr.hairpins.length).toBeLessThan(LEN / 700);
		}
	});

	test('ne se recoupe jamais et ne repasse pas près de lui-même', () => {
		for (const seed of SEEDS) {
			const tr = new Track(seed);
			tr.ensure(LEN);
			const near = minDistance(tr, 60);
			const mid = minDistance(tr, 400);
			const far = minDistance(tr, 1500);
			console.log(`seed ${seed}: Δs>60 → ${near.d.toFixed(1)} m, Δs>400 → ${mid.d.toFixed(1)} m, Δs>1500 → ${far.d.toFixed(1)} m, épingles ${tr.hairpins.length}`);
			expect(near.d).toBeGreaterThan(20);
			expect(mid.d).toBeGreaterThan(150);
			expect(far.d).toBeGreaterThan(420);
		}
	});
});
