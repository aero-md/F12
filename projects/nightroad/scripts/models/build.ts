// Conversion hors ligne des STL de whega (Thingiverse, CC BY 4.0) en GLB pour Night Road.
// Usage : bun scripts/models/build.ts civic=<dossier> bmw=<dossier> porsche=<dossier>
// Chaque dossier contient les STL extraits du zip (caisse, roues, accessoires, et `_all` où les roues
// sont montées : c'est lui qui donne leur position). Sortie : public/models/<id>.glb.
//
// Étapes : repère voiture (avant = -Z, Y haut, origine au sol au milieu de l'empattement, longueur
// réelle de core/cars.ts), roues isolées par différence `_all` − caisse et rangées AVG AVD ARG ARD,
// soudure + simplification, mise en couleur par heuristique (vitres, pneus/jantes), optiques
// émissives posées par lancer de rayons, ancres en nœuds vides.
import { readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import * as THREE from 'three';
import { MODEL_PAINT } from '../../src/car/config';
import { carModel } from '../../src/core/cars';
import type { CarModelId } from '../../src/core/types';
import { writeGlb, type GlbDocument, type GlbPrimitive } from './glb';
import { concat, readStl, simplify, subset, weld, type IndexedMesh } from './mesh';
import { LIGHT_LAYOUTS, type LightSet } from './lights';

/** Ordre des matériaux du GLB (les noms sont lus au chargement). */
export const MATERIALS = ['paint', 'glass', 'trim', 'tyre', 'rim', 'head', 'tail', 'reverse', 'brake3', 'plate', 'garnish', 'grille'] as const;
export type MaterialName = (typeof MATERIALS)[number];
const M = Object.fromEntries(MATERIALS.map((n, i) => [n, i])) as Record<MaterialName, number>;

interface GlassZone {
	/** Hauteur de la ceinture de caisse, et plafond (sous le pavillon), m. */
	belt: number;
	top: number;
	/** Étendue en z (avant = -Z) des vitres, m. */
	z0: number;
	z1: number;
	/** Au-delà de cette composante verticale de la normale, c'est du pavillon (peint). */
	maxUp: number;
	/** Étendue en z des vitres latérales (les montants arrière restent peints). */
	side: [number, number];
	/** Angle maximal entre deux faces voisines d'une même vitre, degrés. */
	crease: number;
}

interface CarConfig {
	body: string;
	all: string;
	extras: { file: string; material: MaterialName }[];
	/** Accessoires présents dans `_all` mais écartés (aileron alternatif). */
	ignore: string[];
	bodyTarget: number;
	extraTarget: number;
	wheelTarget: number;
	/** Fraction du rayon de roue au-delà de laquelle c'est du pneu. */
	rim: number;
	glass: GlassZone;
}

const CARS: Record<CarModelId, CarConfig> = {
	civic: {
		body: 'civic_ek4_body.stl',
		all: 'civic_ek4_all.stl',
		extras: [{ file: 'civic_ek4_spoiler.stl', material: 'paint' }],
		ignore: [],
		bodyTarget: 20000,
		extraTarget: 500,
		wheelTarget: 1600,
		rim: 0.66,
		glass: { belt: 0.9, top: 1.33, z0: -0.95, z1: 1.75, maxUp: 0.9, side: [-0.8, 1.0], crease: 10 },
	},
	bmw: {
		body: 'm3_e36_body.stl',
		all: 'm3_e36_all.stl',
		extras: [],
		ignore: [],
		bodyTarget: 20000,
		extraTarget: 0,
		wheelTarget: 1600,
		rim: 0.68,
		glass: { belt: 0.9, top: 1.3, z0: -1.0, z1: 1.6, maxUp: 0.955, side: [-0.75, 0.85], crease: 10 },
	},
	porsche: {
		body: 'rwb_911_body.stl',
		all: 'rwb_911_all.stl',
		extras: [
			{ file: 'rwb_911_wing2.stl', material: 'paint' },
			{ file: 'rwb_911_canards.stl', material: 'trim' },
		],
		ignore: ['rwb_911_wing1.stl'],
		bodyTarget: 20000,
		extraTarget: 700,
		wheelTarget: 1600,
		rim: 0.72,
		glass: { belt: 0.9, top: 1.25, z0: -0.85, z1: 1.5, maxUp: 0.95, side: [-0.6, 0.6], crease: 10 },
	},
};

/* ── Repère ────────────────────────────────────────────────────────────────── */

interface Frame {
	flip: boolean;
	scale: number;
	dx: number;
	dy: number;
	dz: number;
}

/** STL (x long, y large, z haut) → voiture (X droite, Y haut, Z arrière), sans miroir. */
function toCar(tris: Float32Array, f: Frame): Float32Array {
	const out = new Float32Array(tris.length);
	for (let i = 0; i < tris.length; i += 3) {
		const x = tris[i];
		const y = tris[i + 1];
		const z = tris[i + 2];
		// Avant en -x : (X, Y, Z) = (y, z, x) ; sinon demi-tour autour de Y.
		const X = f.flip ? -y : y;
		const Z = f.flip ? -x : x;
		out[i] = X * f.scale + f.dx;
		out[i + 1] = z * f.scale + f.dy;
		out[i + 2] = Z * f.scale + f.dz;
	}
	return out;
}

function bounds(tris: Float32Array) {
	const min = [Infinity, Infinity, Infinity];
	const max = [-Infinity, -Infinity, -Infinity];
	for (let i = 0; i < tris.length; i += 3) {
		for (let k = 0; k < 3; k++) {
			if (tris[i + k] < min[k]) min[k] = tris[i + k];
			if (tris[i + k] > max[k]) max[k] = tris[i + k];
		}
	}
	return { min, max };
}

/* ── Classement des triangles ──────────────────────────────────────────────── */

function triInfo(m: IndexedMesh, t: number, c: THREE.Vector3, n: THREE.Vector3) {
	const p = m.positions;
	const i = m.indices[t * 3] * 3;
	const j = m.indices[t * 3 + 1] * 3;
	const k = m.indices[t * 3 + 2] * 3;
	c.set((p[i] + p[j] + p[k]) / 3, (p[i + 1] + p[j + 1] + p[k + 1]) / 3, (p[i + 2] + p[j + 2] + p[k + 2]) / 3);
	const ax = p[j] - p[i];
	const ay = p[j + 1] - p[i + 1];
	const az = p[j + 2] - p[i + 2];
	const bx = p[k] - p[i];
	const by = p[k + 1] - p[i + 1];
	const bz = p[k + 2] - p[i + 2];
	n.set(ay * bz - az * by, az * bx - ax * bz, ax * by - ay * bx).normalize();
}

/** Découpe un maillage en primitives par matériau. */
function split(m: IndexedMesh, classify: (t: number) => number): GlbPrimitive[] {
	const tags = new Int32Array(m.indices.length / 3);
	const used = new Set<number>();
	for (let t = 0; t < tags.length; t++) {
		tags[t] = classify(t);
		used.add(tags[t]);
	}
	return [...used].sort((a, b) => a - b).map((mat) => ({ ...subset(m, (t) => tags[t] === mat), material: mat }));
}

/**
 * Vitres : croissance de région sur le maillage plein. Graines au cœur des vitres (bande de ceinture
 * à pavillon ; flancs limités à `side`, pare-brise et lunette partout), extension aux faces voisines
 * tant que l'arête reste douce (< `crease`) et qu'on reste dans la bande : le joint de vitre arrête.
 */
function classifyGlass(m: IndexedMesh, g: GlassZone): Uint8Array {
	const nf = m.indices.length / 3;
	const nv = m.positions.length / 3;
	const cen = new Float32Array(nf * 3);
	const nor = new Float32Array(nf * 3);
	const c = new THREE.Vector3();
	const n = new THREE.Vector3();
	const edges = new Map<number, number[]>();
	for (let t = 0; t < nf; t++) {
		triInfo(m, t, c, n);
		c.toArray(cen, t * 3);
		n.toArray(nor, t * 3);
		for (let e = 0; e < 3; e++) {
			const u = m.indices[t * 3 + e];
			const w = m.indices[t * 3 + ((e + 1) % 3)];
			const key = u < w ? u * nv + w : w * nv + u;
			const l = edges.get(key);
			if (l) l.push(t);
			else edges.set(key, [t]);
		}
	}
	const inBand = (t: number, margin: number) => {
		const y = cen[t * 3 + 1];
		const z = cen[t * 3 + 2];
		const ny = nor[t * 3 + 1];
		return y > g.belt - margin && y < g.top + margin && z > g.z0 - margin && z < g.z1 + margin && ny < g.maxUp && ny > -0.4;
	};
	const mask = new Uint8Array(nf);
	const queue: number[] = [];
	for (let t = 0; t < nf; t++) {
		if (!inBand(t, -0.05)) continue;
		const z = cen[t * 3 + 2];
		const nx = Math.abs(nor[t * 3]);
		const nz = nor[t * 3 + 2];
		const sideways = nx > 0.6;
		const ok = sideways ? z > g.side[0] && z < g.side[1] : Math.abs(nz) > 0.45;
		if (ok && nor[t * 3 + 1] < g.maxUp - 0.03) {
			mask[t] = 1;
			queue.push(t);
		}
	}
	const cosMax = Math.cos((g.crease * Math.PI) / 180);
	while (queue.length) {
		const t = queue.pop() as number;
		for (let e = 0; e < 3; e++) {
			const u = m.indices[t * 3 + e];
			const w = m.indices[t * 3 + ((e + 1) % 3)];
			for (const o of edges.get(u < w ? u * nv + w : w * nv + u) ?? []) {
				if (mask[o] || !inBand(o, 0.03)) continue;
				const dot = nor[t * 3] * nor[o * 3] + nor[t * 3 + 1] * nor[o * 3 + 1] + nor[t * 3 + 2] * nor[o * 3 + 2];
				if (dot < cosMax) continue;
				mask[o] = 1;
				queue.push(o);
			}
		}
	}
	return mask;
}
/* ── Conversion d'une voiture ──────────────────────────────────────────────── */

function triKeys(tris: Float32Array, into: Set<string>) {
	for (let t = 0; t < tris.length; t += 9) into.add(Array.prototype.join.call(tris.subarray(t, t + 9), ','));
}

function build(id: CarModelId, dir: string) {
	const cfg = CARS[id];
	const info = carModel(id);
	const read = (f: string) => readStl(new Uint8Array(readFileSync(join(dir, f))));
	const bodyRaw = read(cfg.body);
	const extrasRaw = cfg.extras.map((e) => read(e.file));
	const known = new Set<string>();
	triKeys(bodyRaw, known);
	for (const e of extrasRaw) triKeys(e, known);
	for (const f of cfg.ignore) triKeys(read(f), known);
	const all = read(cfg.all);
	const wheelList: number[] = [];
	for (let t = 0; t < all.length; t += 9) {
		if (!known.has(Array.prototype.join.call(all.subarray(t, t + 9), ','))) for (let k = 0; k < 9; k++) wheelList.push(all[t + k]);
	}
	const wheelsRaw = new Float32Array(wheelList);

	// Sens : le bout le plus bas est l'avant (capot plus bas que coffre, hayon ou aileron).
	let frame: Frame = { flip: false, scale: 1, dx: 0, dy: 0, dz: 0 };
	let body = toCar(bodyRaw, frame);
	const bb = bounds(body);
	const len = bb.max[2] - bb.min[2];
	const endTop = (front: boolean) => {
		let top = -Infinity;
		for (let i = 0; i < body.length; i += 3) {
			const z = body[i + 2];
			if (front ? z < bb.min[2] + len * 0.18 : z > bb.max[2] - len * 0.18) top = Math.max(top, body[i + 1]);
		}
		return top;
	};
	const flip = endTop(true) > endTop(false);
	frame = { flip, scale: info.length / len, dx: 0, dy: 0, dz: 0 };
	body = toCar(bodyRaw, frame);
	let wheels = toCar(wheelsRaw, frame);

	// Roues : par quadrant autour du centre de la caisse.
	const cb = bounds(body);
	const cx = (cb.min[0] + cb.max[0]) / 2;
	const cz = (cb.min[2] + cb.max[2]) / 2;
	const quad: number[][] = [[], [], [], []];
	for (let t = 0; t < wheels.length; t += 9) {
		const x = (wheels[t] + wheels[t + 3] + wheels[t + 6]) / 3;
		const z = (wheels[t + 2] + wheels[t + 5] + wheels[t + 8]) / 3;
		const q = (z > cz ? 2 : 0) + (x > cx ? 1 : 0);
		for (let k = 0; k < 9; k++) quad[q].push(wheels[t + k]);
	}
	if (quad.some((q) => q.length === 0)) throw new Error(`${id} : roues introuvables dans ${cfg.all}`);
	const hubs = quad.map((q) => {
		const b = bounds(new Float32Array(q));
		return { x: (b.min[0] + b.max[0]) / 2, y: (b.min[1] + b.max[1]) / 2, z: (b.min[2] + b.max[2]) / 2, r: Math.max(b.max[1] - b.min[1], b.max[2] - b.min[2]) / 2, w: b.max[0] - b.min[0], minY: b.min[1] };
	});
	// Origine : au sol, au milieu de l'empattement et de la voie.
	const ground = Math.min(...hubs.map((h) => h.minY));
	const ox = hubs.reduce((s, h) => s + h.x, 0) / 4;
	const oz = hubs.reduce((s, h) => s + h.z, 0) / 4;
	frame = { ...frame, dx: -ox, dy: -ground, dz: -oz };
	body = toCar(bodyRaw, frame);
	wheels = toCar(wheelsRaw, frame);
	const extras = extrasRaw.map((e) => toCar(e, frame));
	for (const h of hubs) {
		h.x -= ox;
		h.y -= ground;
		h.z -= oz;
	}

	/* Caisse */
	// Classement sur le maillage plein, puis simplification par matériau (coutures verrouillées).
	const bodyFull = weld(body);
	const glassMask = classifyGlass(bodyFull, cfg.glass);
	const glassCount = glassMask.reduce((s, v) => s + v, 0);
	const fullCount = glassMask.length;
	const bodyPrims: GlbPrimitive[] = [];
	for (const [mat, keep] of [
		[M.paint, 0],
		[M.glass, 1],
	] as const) {
		const part = subset(bodyFull, (t) => glassMask[t] === keep);
		const share = keep ? glassCount / fullCount : 1 - glassCount / fullCount;
		if (part.indices.length) bodyPrims.push({ ...simplify(part, Math.round(cfg.bodyTarget * share)), material: mat });
	}
	const bodyMesh = concat(bodyPrims);
	for (let i = 0; i < extras.length; i++) {
		const m = simplify(weld(extras[i]), cfg.extraTarget);
		bodyPrims.push({ ...m, material: M[cfg.extras[i].material] });
	}

	/* Roues : AVG AVD ARG ARD, géométrie centrée sur le moyeu */
	const quad2: number[][] = [[], [], [], []];
	for (let t = 0; t < wheels.length; t += 9) {
		const x = (wheels[t] + wheels[t + 3] + wheels[t + 6]) / 3;
		const z = (wheels[t + 2] + wheels[t + 5] + wheels[t + 8]) / 3;
		quad2[(z > 0 ? 2 : 0) + (x > 0 ? 1 : 0)].push(wheels[t] , wheels[t + 1], wheels[t + 2], wheels[t + 3], wheels[t + 4], wheels[t + 5], wheels[t + 6], wheels[t + 7], wheels[t + 8]);
	}
	const wheelMeshes = quad2.map((q, i) => {
		const h = hubs[i];
		const tris = new Float32Array(q);
		for (let k = 0; k < tris.length; k += 3) {
			tris[k] -= h.x;
			tris[k + 1] -= h.y;
			tris[k + 2] -= h.z;
		}
		const m = simplify(weld(tris), cfg.wheelTarget);
		const c = new THREE.Vector3();
		const n = new THREE.Vector3();
		return split(m, (t) => {
			triInfo(m, t, c, n);
			return Math.hypot(c.y, c.z) > h.r * cfg.rim ? M.tyre : M.rim;
		});
	});

	/* Optiques : sur la caisse simplifiée (et ses accessoires pour ce qui s'y pose, 3e stop du becquet) */
	const toMesh = (m: { positions: Float32Array; indices: Uint32Array }) => {
		const mesh = new THREE.Mesh(new THREE.BufferGeometry().setAttribute('position', new THREE.BufferAttribute(m.positions, 3)).setIndex(new THREE.BufferAttribute(m.indices, 1)));
		mesh.updateMatrixWorld(true);
		return mesh;
	};
	const target = toMesh(bodyMesh);
	const full = toMesh(concat(bodyPrims));
	const lights: LightSet = LIGHT_LAYOUTS[id](target, full);
	const lightPrims: GlbPrimitive[] = [];
	for (const [name, geos] of Object.entries(lights.meshes) as [MaterialName, THREE.BufferGeometry[]][]) {
		if (!geos.length) continue;
		const parts = geos.map((g) => ({ positions: new Float32Array(g.getAttribute('position').array), indices: new Uint32Array(g.getIndex()!.array) }));
		lightPrims.push({ ...concat(parts), material: M[name] });
	}

	const doc: GlbDocument = {
		materials: MATERIALS.map((name) => ({
			name,
			color: name === 'paint' ? MODEL_PAINT[id] : name === 'glass' ? 0x0b1017 : name === 'trim' || name === 'grille' ? 0x141518 : name === 'tyre' ? 0x18181a : name === 'rim' ? 0xb4b8be : name === 'tail' || name === 'brake3' || name === 'garnish' ? 0x55070b : 0xdfe4ea,
			metallic: name === 'rim' ? 0.6 : 0.1,
			roughness: name === 'glass' ? 0.25 : name === 'paint' ? 0.45 : 0.8,
			emissive: name === 'head' ? 0xffe2b8 : name === 'tail' ? 0xff1a10 : undefined,
		})),
		meshes: [{ name: 'body', primitives: bodyPrims }, ...wheelMeshes.map((p, i) => ({ name: `wheel_${WHEEL_NAMES[i]}`, primitives: p }))],
		nodes: [],
		roots: [],
	};
	if (lightPrims.length) doc.meshes.push({ name: 'lights', primitives: lightPrims });
	const nodes = doc.nodes;
	nodes.push({ name: 'body', mesh: 0 });
	for (let i = 0; i < 4; i++) nodes.push({ name: `wheel_${WHEEL_NAMES[i]}`, mesh: i + 1, translation: [hubs[i].x, hubs[i].y, hubs[i].z] });
	if (lightPrims.length) nodes.push({ name: 'lights', mesh: 5 });
	const fb = bounds(body);
	const anchors: Record<string, THREE.Vector3> = {
		...lights.anchors,
		bumperCam: new THREE.Vector3(0, 0.55, fb.min[2] - 0.06),
		cameraTarget: new THREE.Vector3(0, 0.95, 0.15),
	};
	for (const [name, p] of Object.entries(anchors)) nodes.push({ name: `anchor_${name}`, translation: [p.x, p.y, p.z] });
	const root = nodes.length;
	nodes.push({ name: id, children: nodes.map((_, i) => i) });
	doc.roots = [root];

	const glb = writeGlb(doc);
	const out = resolve(import.meta.dir, '../../public/models', `${id}.glb`);
	writeFileSync(out, glb);
	const tri = (p: { indices: Uint32Array }[]) => p.reduce((s, x) => s + x.indices.length / 3, 0);
	console.log(
		`${id} : sens ${flip ? 'retourné' : 'direct'}, échelle ${frame.scale.toFixed(4)}, caisse ${tri(bodyPrims)} tri, roues ${wheelMeshes.map(tri).join('/')} tri, ` +
			`optiques ${tri(lightPrims)} tri, empattement ${(hubs[2].z - hubs[0].z).toFixed(3)} m, voie ${(hubs[1].x - hubs[0].x).toFixed(3)}/${(hubs[3].x - hubs[2].x).toFixed(3)} m, ` +
			`rayon ${hubs.map((h) => h.r.toFixed(3)).join('/')} m, largeur pneus ${hubs.map((h) => h.w.toFixed(3)).join('/')} m, ` +
			`caisse ${(fb.max[0] - fb.min[0]).toFixed(2)} × ${(fb.max[1] - fb.min[1]).toFixed(2)} × ${(fb.max[2] - fb.min[2]).toFixed(2)} m (z ${fb.min[2].toFixed(2)}…${fb.max[2].toFixed(2)}), ` +
			`${(glb.byteLength / 1024).toFixed(0)} Ko → ${out}`,
	);
}

const WHEEL_NAMES = ['FL', 'FR', 'RL', 'RR'] as const;

const args = Object.fromEntries(process.argv.slice(2).map((a) => a.split('=') as [string, string]));
for (const id of Object.keys(CARS) as CarModelId[]) {
	if (args[id]) build(id, args[id]);
}
