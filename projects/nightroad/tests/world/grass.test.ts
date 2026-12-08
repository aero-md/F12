import { describe, expect, test } from 'bun:test';
import * as THREE from 'three';
import { newGround, newRoadFrame, newRoadProjection } from '../../src/core/util';
import { createWorld } from '../../src/world';
import { Track } from '../../src/world/track';

/** Touffes d'herbe chargées, en coordonnées monde. */
function tufts(world: ReturnType<typeof createWorld>, out: THREE.Vector3[]) {
	world.object.traverse((o) => {
		const m = o as THREE.Mesh;
		if (!m.isMesh || m.name !== 'grass') return;
		const a = m.geometry.getAttribute('aG0');
		for (let i = 0; i < a.count; i++) out.push(new THREE.Vector3(a.getX(i), a.getY(i), a.getZ(i)).add(m.position));
	});
	return out;
}

describe('herbe', () => {
	test('jamais sur la chaussée, le gravier ni la roche ; dense près des bas-côtés', () => {
		for (const seed of [123, 777, 9001]) {
			const world = createWorld({ seed, quality: 'high' });
			const track = new Track(seed);
			const f = newRoadFrame();
			const g = newGround();
			const pr = newRoadProjection();
			const tmp = new THREE.Vector3();
			let n = 0;
			let near = 0;
			let far = 0;
			for (let s = 10; s < 1500; s += 120) {
				world.sample(s, f);
				for (let i = 0; i < 10; i++) world.update(0, f.position);
				const pts = tufts(world, []);
				for (const p of pts) {
					world.project(p, undefined, pr);
					// Derrière le départ (cul-de-sac), project ramène à s = 0 : c'est du terrain.
					if (pr.s < 0.01 && tmp.subVectors(p, pr.frame.position).dot(pr.frame.tangent) < -1) continue;
					track.evalAt(pr.s);
					const edge = track.ew / 2 + track.egw;
					const e = Math.abs(pr.lateral) - edge;
					// Hors accotement (la rampe de 1 m peut en porter le bord) ; tolérance du tracé grossier.
					expect(e).toBeGreaterThan(0.25);
					world.groundAt(p.x, p.z, g);
					if (g.surface === 'grass') expect(g.normal.y).toBeGreaterThan(0.79);
					if (e < 6) near++;
					else if (e > 20 && e < 26) far++;
					n++;
				}
			}
			console.log(`seed ${seed} : ${n} touffes inspectées, bande 0-6 m : ${near}, bande 20-26 m : ${far}`);
			expect(n).toBeGreaterThan(2000);
			expect(near).toBeGreaterThan(far);
			world.dispose();
		}
	});

	test('rien en low, LOD par distance, dispose libère tout', () => {
		const low = createWorld({ seed: 5, quality: 'low' });
		const sp = low.spawn();
		for (let i = 0; i < 10; i++) low.update(0, sp.position);
		expect(tufts(low, []).length).toBe(0);
		low.dispose();

		const world = createWorld({ seed: 5, quality: 'medium' });
		for (let i = 0; i < 10; i++) world.update(0, sp.position);
		const meshes: THREE.Mesh[] = [];
		world.object.traverse((o) => {
			if ((o as THREE.Mesh).isMesh && o.name === 'grass') meshes.push(o as THREE.Mesh);
		});
		expect(meshes.length).toBeGreaterThan(0);
		// Dessinées : un préfixe, d'autant plus court que la dalle est loin ; jamais au-delà de la portée.
		for (const m of meshes) {
			const geo = m.geometry as THREE.InstancedBufferGeometry;
			const total = geo.getAttribute('aG0').count;
			expect(geo.instanceCount).toBeLessThanOrEqual(total);
			const c = new THREE.Vector3(m.position.x + 32, sp.position.y, m.position.z + 32);
			if (c.distanceTo(sp.position) < 40) expect(geo.instanceCount).toBe(total);
		}
		let disposed = 0;
		for (const m of meshes) m.geometry.addEventListener('dispose', () => disposed++);
		world.dispose();
		expect(disposed).toBe(meshes.length);
		expect(world.object.children.length).toBe(0);
	});

	test('construction étalée : chaque étape reste sous le budget de frame', () => {
		const world = createWorld({ seed: 123, quality: 'high' });
		const f = newRoadFrame();
		world.sample(10, f);
		for (let i = 0; i < 10; i++) world.update(0, f.position);
		// À 150 km/h, frames de 1/60 s : on mesure world.update pendant 30 s de route.
		let worst = 0;
		let total = 0;
		const n = 30 * 60;
		for (let i = 0; i < n; i++) {
			world.sample(10 + (i * 41.7) / 60, f);
			const t0 = performance.now();
			world.update(1 / 60, f.position);
			const dt = performance.now() - t0;
			total += dt;
			if (dt > worst) worst = dt;
		}
		console.log(`world.update à 150 km/h (high) : moyenne ${(total / n).toFixed(3)} ms, pire ${worst.toFixed(2)} ms`);
		// Budget 2,5 ms, plus une étape en cours ; 10 ms seulement si une tâche devient urgente.
		expect(total / n).toBeLessThan(1.5);
		world.dispose();
	});
});
