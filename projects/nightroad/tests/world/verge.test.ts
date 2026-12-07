import { describe, expect, test } from 'bun:test';
import * as THREE from 'three';
import { newGround, newRoadFrame, newRoadProjection } from '../../src/core/util';
import { createWorld } from '../../src/world';
import { Track } from '../../src/world/track';

/**
 * Bas-côté roulable : du bord de l'accotement jusqu'à l'obstacle dur (glissière, paroi, lisière), le
 * sol ne descend pas à plus de 0,3 m sous le bord de l'accotement, et il n'y a pas de marche.
 */
function checkVerge(seed: number, from: number, to: number, step: number) {
	const world = createWorld({ seed, quality: 'low' });
	const track = new Track(seed); // même graine = même tracé, pour connaître la largeur d'accotement
	const f = newRoadFrame();
	const g = newGround();
	const out = newRoadProjection();
	const p = new THREE.Vector3();
	let worst = { drop: 0, s: 0, lat: 0 };
	let maxStep = { dh: 0, s: 0, lat: 0 };
	let n = 0;
	let loaded = -Infinity;
	for (let s = from; s < to; s += step) {
		world.sample(s, f);
		if (s - loaded > 40) {
			for (let i = 0; i < 30; i++) world.update(0, f.position);
			loaded = s;
		}
		track.evalAt(s);
		const edge = track.ew / 2 + track.egw;
		world.project(f.position, s, out);
		for (const side of [-1, 1]) {
			const wall = side < 0 ? -out.wallLeft : out.wallRight;
			// Bord de l'accotement (plan du dévers prolongé).
			const yEdge = f.position.y + side * edge * f.right.y;
			let prev = yEdge;
			for (let l = edge + 0.05; l <= wall + 1e-6; l += 0.1) {
				p.copy(f.position).addScaledVector(f.right, side * l);
				world.project(p, s, out);
				if (Math.abs(out.s - s) > 3) continue; // une autre jambe d'épingle est plus près
				world.groundAt(p.x, p.z, g);
				const drop = yEdge - g.height;
				if (drop > worst.drop) worst = { drop, s, lat: side * l };
				const dh = prev - g.height; // descente seulement : un talus qui monte est permis
				if (l <= edge + 1.2 && dh > maxStep.dh) maxStep = { dh, s, lat: side * l };
				prev = g.height;
				n++;
			}
		}
	}
	world.dispose();
	return { worst, maxStep, n };
}

describe('bas-côté', () => {
	test('points remontés par la voiture (graines 123 et 777)', () => {
		for (const [seed, ss] of [
			[123, [426, 460, 500, 531]],
			[777, [355]],
		] as const) {
			for (const s of ss) {
				const r = checkVerge(seed, s - 2, s + 2, 0.5);
				expect(r.n).toBeGreaterThan(20);
				expect(r.worst.drop).toBeLessThanOrEqual(0.3);
			}
		}
	});

	test('jamais plus de 0,3 m sous le bord jusqu’au mur, sans marche (plusieurs graines)', () => {
		for (const seed of [123, 777, 4242, 9001, 31337]) {
			const r = checkVerge(seed, 5, 2500, 1.7);
			console.log(
				`seed ${seed}: creux max ${r.worst.drop.toFixed(3)} m (s=${r.worst.s.toFixed(0)}, l=${r.worst.lat.toFixed(1)}), ` +
					`descente max ${r.maxStep.dh.toFixed(3)} m / 10 cm (s=${r.maxStep.s.toFixed(0)}, l=${r.maxStep.lat.toFixed(1)}), ${r.n} points`,
			);
			expect(r.worst.drop).toBeLessThanOrEqual(0.3);
			// Transition gravier → bas-côté : rampe ≥ 0,5 m, au plus 4 cm de descente sur 10 cm (rampe de 30 % + dévers).
			expect(r.maxStep.dh).toBeLessThan(0.04);
		}
	});
});
