// Les GLB servis (public/models, produits par scripts/models/build.ts) respectent ce que le jeu
// attend : nœuds nommés, matériaux connus, budget, ancres et roues plausibles.
import { describe, expect, test } from 'bun:test';
import { readFileSync, statSync } from 'node:fs';
import { resolve } from 'node:path';
import { Box3, Triangle, Vector3 } from 'three';
import { CAR_MODELS } from '../../src/core/cars';

interface Gltf {
	nodes: { name: string; mesh?: number; translation?: number[]; children?: number[] }[];
	meshes: { name: string; primitives: { attributes: { POSITION: number }; indices: number; material: number }[] }[];
	materials: { name: string }[];
	accessors: { count: number; bufferView: number; min?: number[]; max?: number[] }[];
	bufferViews: { byteOffset?: number }[];
	/** Données binaires (hors JSON). */
	bin: Uint8Array;
}

function readGltf(path: string): Gltf {
	const buf = readFileSync(path);
	const dv = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
	expect(dv.getUint32(0, true)).toBe(0x46546c67);
	const len = dv.getUint32(12, true);
	const json = JSON.parse(new TextDecoder().decode(buf.subarray(20, 20 + len)));
	// Copie : le Buffer de Node partage un pool, son `.buffer` ne commence pas au GLB.
	return { ...json, bin: Uint8Array.from(buf.subarray(20 + len + 8)) };
}

/** Positions (x, y, z à plat) d'un accesseur VEC3 flottant. */
function positions(g: Gltf, accessor: number): Float32Array {
	const a = g.accessors[accessor];
	const off = g.bufferViews[a.bufferView].byteOffset ?? 0;
	return new Float32Array(g.bin.slice(off, off + a.count * 12).buffer);
}

/** Positions de tous les sommets d'un maillage nommé, éventuellement d'un seul matériau. */
function meshPositions(g: Gltf, mesh: string, material?: string): Float32Array[] {
	return g.meshes.find((m) => m.name === mesh)!.primitives.filter((p) => !material || g.materials[p.material].name === material).map((p) => positions(g, p.attributes.POSITION));
}

/** Demi-angle du cône des phares de la nuit (night/tune.ts, beamAngle). */
const BEAM = 0.68;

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
			// Ancres : phares devant l'essieu avant et près du nez (sur les ailes pour la Porsche), feux
			// derrière, symétriques, à hauteur d'optique.
			const a = (n: string) => node(`anchor_${n}`)!.translation!;
			const body = meshPositions(g, 'body');
			let front = Infinity;
			for (const p of body) for (let i = 2; i < p.length; i += 3) front = Math.min(front, p[i]);
			expect(a('headlightR')[2]).toBeLessThan(hub('FL')[2] - 0.4);
			expect(a('headlightR')[2]).toBeGreaterThan(front - 0.06);
			expect(a('taillightR')[2]).toBeGreaterThan(1.9);
			// Le cône du spot de la nuit n'attrape pas la caisse (pas de reflet sur le bouclier ou l'aile).
			const h = a('headlightR');
			let inCone = 0;
			for (const p of body)
				for (let i = 0; i < p.length; i += 3) {
					const along = h[2] - p[i + 2];
					if (along > 0.005 && Math.hypot(p[i] - h[0], p[i + 1] - h[1]) < along * Math.tan(BEAM)) inCone++;
				}
			expect(inCone).toBe(0);
			expect(a('headlightL')[0]).toBeCloseTo(-a('headlightR')[0], 5);
			expect(a('taillightL')[0]).toBeCloseTo(-a('taillightR')[0], 5);
			for (const n of ['headlightR', 'taillightR']) {
				expect(a(n)[1]).toBeGreaterThan(0.5);
				expect(a(n)[1]).toBeLessThan(1);
			}
			expect(a('bumperCam')[2]).toBeLessThan(-2);
		});

		test(`${info.id} : optiques collées à la caisse et symétriques`, () => {
			const g = readGltf(resolve(import.meta.dir, '../../public', info.file));
			// Triangles de la caisse (accessoires compris), rangés dans une grille de 10 cm.
			const tris: Triangle[] = [];
			for (const p of g.meshes.find((m) => m.name === 'body')!.primitives) {
				const pos = positions(g, p.attributes.POSITION);
				const a = g.accessors[p.indices];
				const off = g.bufferViews[a.bufferView].byteOffset ?? 0;
				const idx = pos.length / 3 < 65536 ? new Uint16Array(g.bin.slice(off, off + a.count * 2).buffer) : new Uint32Array(g.bin.slice(off, off + a.count * 4).buffer);
				const v = (i: number) => new Vector3(pos[i * 3], pos[i * 3 + 1], pos[i * 3 + 2]);
				for (let t = 0; t < idx.length; t += 3) tris.push(new Triangle(v(idx[t]), v(idx[t + 1]), v(idx[t + 2])));
			}
			const CELL = 0.1;
			const key = (x: number, y: number, z: number) => `${Math.floor(x / CELL)},${Math.floor(y / CELL)},${Math.floor(z / CELL)}`;
			const grid = new Map<string, Triangle[]>();
			const box = new Box3();
			for (const t of tris) {
				box.setFromPoints([t.a, t.b, t.c]);
				for (let x = Math.floor(box.min.x / CELL); x <= Math.floor(box.max.x / CELL); x++)
					for (let y = Math.floor(box.min.y / CELL); y <= Math.floor(box.max.y / CELL); y++)
						for (let z = Math.floor(box.min.z / CELL); z <= Math.floor(box.max.z / CELL); z++) {
							const k = `${x},${y},${z}`;
							const l = grid.get(k);
							if (l) l.push(t);
							else grid.set(k, [t]);
						}
			}
			const q = new Vector3();
			const c = new Vector3();
			const distance = (x: number, y: number, z: number) => {
				q.set(x, y, z);
				let best = Infinity;
				for (const t of grid.get(key(x, y, z)) ?? []) best = Math.min(best, t.closestPointToPoint(q, c).distanceTo(q));
				return best;
			};
			for (const p of g.meshes.find((m) => m.name === 'lights')!.primitives) {
				const name = g.materials[p.material].name;
				const pos = positions(g, p.attributes.POSITION);
				let worst = 0;
				for (let i = 0; i < pos.length; i += 3) worst = Math.max(worst, distance(pos[i], pos[i + 1], pos[i + 2]));
				// Décollement de 3 à 6 mm : ni flottante, ni partie sur une autre surface.
				if (worst >= 0.012) console.log(`${info.id} ${name} : sommet à ${(worst * 100).toFixed(1)} cm de la caisse`);
				expect(worst).toBeLessThan(0.012);
				// Symétrie : la moitié gauche est le miroir de la droite, à 1,5 cm près.
				const right = new Box3();
				const left = new Box3();
				for (let i = 0; i < pos.length; i += 3) {
					if (pos[i] > 0.01) right.expandByPoint(q.set(pos[i], pos[i + 1], pos[i + 2]));
					else if (pos[i] < -0.01) left.expandByPoint(q.set(-pos[i], pos[i + 1], pos[i + 2]));
				}
				if (right.isEmpty() || left.isEmpty()) continue;
				for (const k of ['min', 'max'] as const)
					for (const ax of ['x', 'y', 'z'] as const) expect(Math.abs(right[k][ax] - left[k][ax])).toBeLessThan(0.015);
			}
		});
	}
});
