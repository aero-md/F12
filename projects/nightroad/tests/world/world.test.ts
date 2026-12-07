import { describe, expect, test } from 'bun:test';
import * as THREE from 'three';
import { newGround, newRoadFrame, newRoadProjection } from '../../src/core/util';
import { createWorld } from '../../src/world';

function load(seed: number) {
	const world = createWorld({ seed, quality: 'low' });
	const sp = world.spawn();
	for (let i = 0; i < 40; i++) world.update(0, sp.position);
	return { world, sp };
}

describe('monde', () => {
	test('spawn sur la chaussée, voie de droite, s ≈ 10', () => {
		const { world, sp } = load(123);
		const p = world.project(sp.position);
		expect(p.s).toBeGreaterThan(8);
		expect(p.s).toBeLessThan(12);
		expect(p.lateral).toBeGreaterThan(0.8);
		expect(p.lateral).toBeLessThan(p.frame.width / 2);
		const g = world.groundAt(sp.position.x, sp.position.z);
		expect(g.surface).toBe('asphalt');
		expect(Math.abs(g.height - sp.position.y)).toBeLessThan(0.01);
		world.dispose();
	});

	test('groundAt = sommets du maillage de terrain', () => {
		const { world } = load(777);
		const g = newGround();
		let checked = 0;
		world.object.traverse((o) => {
			const m = o as THREE.Mesh;
			if (!m.isMesh || (o as THREE.InstancedMesh).isInstancedMesh || !m.parent?.name.startsWith('tile')) return;
			const pos = m.geometry.getAttribute('position');
			for (let i = 0; i < pos.count; i += 37) {
				const x = pos.getX(i);
				const z = pos.getZ(i);
				world.groundAt(x + 0.01, z + 0.01, g);
				if (g.surface !== 'grass') continue;
				expect(Math.abs(g.height - pos.getY(i))).toBeLessThan(0.05);
				checked++;
			}
		});
		expect(checked).toBeGreaterThan(100);
		world.dispose();
	});

	test('le terrain ne dépasse pas de la chaussée', () => {
		const { world } = load(4242);
		const f = newRoadFrame();
		const g = newGround();
		const p = new THREE.Vector3();
		for (let s = 0; s < 400; s += 1.3) {
			world.sample(s, f);
			for (const l of [-0.98, -0.5, 0, 0.5, 0.98]) {
				p.copy(f.position).addScaledVector(f.right, (l * f.width) / 2);
				world.groundAt(p.x, p.z, g);
				expect(g.surface).toBe('asphalt');
				expect(Math.abs(g.height - p.y)).toBeLessThan(0.02);
			}
		}
		world.dispose();
	});

	test('project : murs encadrent la chaussée, recherche locale rapide', () => {
		const { world } = load(31337);
		const f = newRoadFrame();
		const out = newRoadProjection();
		const p = new THREE.Vector3();
		let hint = 0;
		for (let s = 0; s < 500; s += 0.7) {
			world.sample(s, f);
			p.copy(f.position).addScaledVector(f.right, 1.2);
			world.project(p, hint, out);
			hint = out.s;
			expect(Math.abs(out.s - s)).toBeLessThan(0.05);
			expect(Math.abs(out.lateral - 1.2)).toBeLessThan(0.05);
			expect(out.wallLeft).toBeLessThan(-f.width / 2);
			expect(out.wallRight).toBeGreaterThan(f.width / 2);
		}
		world.dispose();
	});

	test('aucun arbre ni rocher sur la route ou en deçà des obstacles durs', () => {
		for (const seed of [5, 123, 9001]) {
			const world = createWorld({ seed, quality: 'high' });
			const f = newRoadFrame();
			const p = new THREE.Vector3();
			const m = new THREE.Matrix4();
			const out = newRoadProjection();
			let n = 0;
			// On roule 3 km en chargeant tout, et on inspecte le décor de chaque dalle.
			for (let s = 10; s < 3000; s += 50) {
				world.sample(s, f);
				for (let i = 0; i < 20; i++) world.update(0, f.position);
				world.object.traverse((o) => {
					const im = o as THREE.InstancedMesh;
					if (!im.isInstancedMesh || !o.parent?.name.startsWith('tile')) return;
					for (let i = 0; i < im.count; i++) {
						im.getMatrixAt(i, m);
						p.setFromMatrixPosition(m);
						world.project(p, undefined, out);
						const d = p.distanceTo(out.frame.position);
						if (d > 40) continue;
						const wall = out.lateral < 0 ? -out.wallLeft : out.wallRight;
						expect(Math.abs(out.lateral)).toBeGreaterThan(wall);
						n++;
					}
				});
			}
			expect(n).toBeGreaterThan(200);
			world.dispose();
		}
	});

	test('groundAt rapide (< 10 µs)', () => {
		const { world, sp } = load(2026);
		const f = newRoadFrame();
		const g = newGround();
		const p = new THREE.Vector3();
		const N = 20000;
		const t0 = performance.now();
		for (let i = 0; i < N; i++) {
			const s = 10 + (i % 2000) * 0.05;
			world.sample(s, f);
			p.copy(f.position).addScaledVector(f.right, ((i % 7) - 3) * 1.5);
			world.groundAt(p.x, p.z, g);
		}
		const us = ((performance.now() - t0) * 1000) / N;
		console.log(`groundAt + sample : ${us.toFixed(2)} µs`);
		expect(us).toBeLessThan(10);
		void sp;
		world.dispose();
	});
});
