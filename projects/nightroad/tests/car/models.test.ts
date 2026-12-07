// Les GLB servis (public/models, produits par scripts/models/build.ts) respectent ce que le jeu
// attend : nœuds nommés, matériaux connus, budget, ancres et roues plausibles.
import { describe, expect, test } from 'bun:test';
import { readFileSync, statSync } from 'node:fs';
import { resolve } from 'node:path';
import { CAR_MODELS } from '../../src/core/cars';

interface Gltf {
	nodes: { name: string; mesh?: number; translation?: number[]; children?: number[] }[];
	meshes: { name: string; primitives: { indices: number; material: number }[] }[];
	materials: { name: string }[];
	accessors: { count: number }[];
}

function readGltf(path: string): Gltf {
	const buf = readFileSync(path);
	const dv = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
	expect(dv.getUint32(0, true)).toBe(0x46546c67);
	const len = dv.getUint32(12, true);
	return JSON.parse(new TextDecoder().decode(buf.subarray(20, 20 + len)));
}

const KNOWN = new Set(['paint', 'glass', 'trim', 'tyre', 'rim', 'head', 'tail', 'reverse', 'brake3', 'plate', 'garnish', 'grille']);

describe('modèles GLB', () => {
	for (const info of CAR_MODELS) {
		test(`${info.id} : structure, budget, ancres`, () => {
			const path = resolve(import.meta.dir, '../../public', info.file);
			expect(statSync(path).size).toBeLessThan(1024 * 1024);
			const g = readGltf(path);
			const node = (name: string) => g.nodes.find((n) => n.name === name);
			for (const n of ['body', 'lights', 'wheel_FL', 'wheel_FR', 'wheel_RL', 'wheel_RR']) expect(node(n)).toBeDefined();
			for (const m of g.materials) expect(KNOWN.has(m.name)).toBe(true);
			const tris = g.meshes.reduce((s, m) => s + m.primitives.reduce((t, p) => t + g.accessors[p.indices].count / 3, 0), 0);
			expect(tris).toBeGreaterThan(15000);
			expect(tris).toBeLessThan(32000);
			// Le corps a de la peinture et des vitres ; les optiques ont phares et feux.
			const mats = (mesh: string) => new Set(g.meshes.find((m) => m.name === mesh)!.primitives.map((p) => g.materials[p.material].name));
			expect(mats('body').has('paint')).toBe(true);
			expect(mats('body').has('glass')).toBe(true);
			expect(mats('lights').has('head')).toBe(true);
			expect(mats('lights').has('tail')).toBe(true);
			// Roues : avant à -Z, gauche à -X, moyeux à hauteur du rayon (sol en y = 0).
			const hub = (w: string) => node(`wheel_${w}`)!.translation!;
			expect(hub('FL')[2]).toBeLessThan(-1);
			expect(hub('RL')[2]).toBeGreaterThan(1);
			expect(hub('FL')[0]).toBeLessThan(-0.6);
			expect(hub('FR')[0]).toBeGreaterThan(0.6);
			for (const w of ['FL', 'FR', 'RL', 'RR']) {
				expect(hub(w)[1]).toBeGreaterThan(0.27);
				expect(hub(w)[1]).toBeLessThan(0.36);
			}
			// Origine au milieu de l'empattement.
			expect(Math.abs(hub('FL')[2] + hub('RL')[2])).toBeLessThan(0.01);
			// Ancres : phares devant, feux derrière, symétriques, à hauteur d'optique.
			const a = (n: string) => node(`anchor_${n}`)!.translation!;
			expect(a('headlightR')[2]).toBeLessThan(-1.9);
			expect(a('taillightR')[2]).toBeGreaterThan(1.9);
			expect(a('headlightL')[0]).toBeCloseTo(-a('headlightR')[0], 5);
			expect(a('taillightL')[0]).toBeCloseTo(-a('taillightR')[0], 5);
			for (const n of ['headlightR', 'taillightR']) {
				expect(a(n)[1]).toBeGreaterThan(0.5);
				expect(a(n)[1]).toBeLessThan(1);
			}
			expect(a('bumperCam')[2]).toBeLessThan(-2);
		});
	}
});
