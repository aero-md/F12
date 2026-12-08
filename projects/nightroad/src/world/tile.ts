// Dalle de terrain de TILE m de côté, grille régulière de STEP m alignée sur le monde : les dalles
// voisines partagent exactement leurs sommets de bord. Hauteurs gardées (Float32) pour groundAt.
import * as THREE from 'three';
import type { Ctx } from './context';
import type { GrassPatch } from './grass';
import { clamp01, gnoise2, hash, smoothstep, unit } from './noise';
import { RAIL_STEP } from './profile';
import { RS } from './terrain';

export const TILE = 64;
export const RES = 32;
export const STEP = TILE / RES;
/** Côté de la grille avec une rangée de marge (pentes et couleurs cohérentes aux bords). */
export const A = RES + 3;
/** Période des coordonnées de texture du terrain, m (multiple de TILE et des périodes de textures). */
const TEX_P = 1024;
/** Rayon de collecte des segments autour du centre d'une dalle. */
export const GATHER = RS + TILE * 0.71 + 64;

export const tileKey = (tx: number, tz: number) => (tx + 32768) * 65536 + (tz + 32768);

export interface Tile {
	key: number;
	tx: number;
	tz: number;
	refs: number;
	list: Int32Array | null;
	/** Hauteurs (A × A), indice (j + 1)·A + (i + 1) pour i, j ∈ [-1, RES + 1]. */
	h: Float32Array;
	/** Distance au bord de route le plus proche, même indexation. */
	e: Float32Array;
	/** Hauteur au-dessus de la route la plus proche, même indexation. */
	r: Float32Array;
	/** Distance au-delà de la lisière (< 0 : en deçà), même indexation. */
	l: Float32Array;
	/** Densité de forêt aux sommets du maillage (rempli avec le maillage), même indexation. */
	f: Float32Array;
	rowsDone: number;
	group: THREE.Group;
	done: boolean;
	/** Herbe de la dalle (grass.ts), construite à la demande près de la voiture. */
	grass: GrassPatch | null;
	grassJob: { dead: boolean } | null;
}

const C_GRASS = new THREE.Color(0x3a4630);
const C_FLOOR = new THREE.Color(0x2c3626);
const C_DIRT = new THREE.Color(0x46423a);
const C_ROCK = new THREE.Color(0x5a5852);

export function createTile(tx: number, tz: number): Tile {
	const group = new THREE.Group();
	group.name = `tile${tx},${tz}`;
	return {
		key: tileKey(tx, tz),
		tx,
		tz,
		refs: 0,
		list: null,
		h: new Float32Array(A * A),
		e: new Float32Array(A * A),
		r: new Float32Array(A * A),
		l: new Float32Array(A * A),
		f: new Float32Array(A * A),
		rowsDone: 0,
		group,
		done: false,
		grass: null,
		grassJob: null,
	};
}

/** Densité de forêt 0..1 en (x, z). */
export function forest(seed: number, x: number, z: number): number {
	return clamp01(0.55 + 0.75 * gnoise2(seed ^ 0xf0f0, x / 180, z / 180) + 0.3 * gnoise2(seed ^ 0x0f0f, x / 45, z / 45));
}

/** Hauteur interpolée comme le GPU (diagonale (0,0)-(1,1)), et pente. Coordonnées locales en mailles. */
export function sampleGrid(h: Float32Array, fx: number, fz: number, outN?: THREE.Vector3): number {
	let i = Math.floor(fx);
	let j = Math.floor(fz);
	if (i < 0) i = 0;
	else if (i > RES - 1) i = RES - 1;
	if (j < 0) j = 0;
	else if (j > RES - 1) j = RES - 1;
	const u = fx - i;
	const v = fz - j;
	const b = (j + 1) * A + (i + 1);
	const h00 = h[b];
	const h10 = h[b + 1];
	const h01 = h[b + A];
	const h11 = h[b + A + 1];
	let gx: number;
	let gz: number;
	if (v >= u) {
		gx = h11 - h01;
		gz = h01 - h00;
	} else {
		gx = h10 - h00;
		gz = h11 - h10;
	}
	if (outN) outN.set(-gx / STEP, 1, -gz / STEP).normalize();
	return h00 + gx * u + gz * v;
}

function* heights(ctx: Ctx, t: Tile): Generator<void, void, void> {
	const x0 = t.tx * TILE;
	const z0 = t.tz * TILE;
	if (!t.list) t.list = ctx.terrain.gather(x0 + TILE / 2, z0 + TILE / 2, GATHER);
	const list = t.list;
	const tr = ctx.track;
	const ter = ctx.terrain;
	while (t.rowsDone < A) {
		const j = t.rowsDone - 1;
		for (let i = -1; i <= RES + 1; i++) {
			const k = (j + 1) * A + (i + 1);
			t.h[k] = ter.height(x0 + i * STEP, z0 + j * STEP, list);
			t.e[k] = ter.nearE;
			tr.evalAt(ter.nearS);
			t.r[k] = t.h[k] - tr.ey;
			t.l[k] = ter.nearE - ctx.profile.treeOff(Math.round(ter.nearS / RAIL_STEP), ter.nearSide);
		}
		t.rowsDone++;
		if (t.rowsDone % 4 === 0) yield;
	}
}

function mesh(ctx: Ctx, t: Tile): THREE.Mesh {
	const n = RES + 1;
	const pos = new Float32Array(n * n * 3);
	const col = new Float32Array(n * n * 3);
	// Coordonnées de texture : x, z modulo TEX_P (les dalles ne chevauchent jamais un multiple de TEX_P).
	const tex = new Float32Array(n * n * 2);
	// Poids des matières pour le shader : forêt, terre, roche ; et hauteur au-dessus de la route.
	const mat = new Float32Array(n * n * 4);
	const x0 = t.tx * TILE;
	const z0 = t.tz * TILE;
	const ox = ((x0 % TEX_P) + TEX_P) % TEX_P;
	const oz = ((z0 % TEX_P) + TEX_P) % TEX_P;
	const c = new THREE.Color();
	for (let j = 0; j < n; j++) {
		for (let i = 0; i < n; i++) {
			const k = (j + 1) * A + (i + 1);
			const x = x0 + i * STEP;
			const z = z0 + j * STEP;
			const v = (j * n + i) * 3;
			const w = j * n + i;
			pos[v] = x;
			pos[v + 1] = t.h[k];
			pos[v + 2] = z;
			tex[w * 2] = ox + i * STEP;
			tex[w * 2 + 1] = oz + j * STEP;
			const gx = (t.h[k + 1] - t.h[k - 1]) / (2 * STEP);
			const gz = (t.h[k + A] - t.h[k - A]) / (2 * STEP);
			const slope = Math.sqrt(gx * gx + gz * gz);
			const f = forest(ctx.seed, x, z);
			t.f[k] = f;
			const wf = 0.85 * f;
			const wd = 1 - smoothstep(0.3, 3.5, t.e[k]);
			const wr = smoothstep(0.8, 1.25, slope);
			c.copy(C_GRASS).lerp(C_FLOOR, wf);
			c.lerp(C_DIRT, wd);
			c.lerp(C_ROCK, wr);
			const jit = 0.93 + 0.14 * unit(hash(ctx.seed, Math.round(x / STEP), Math.round(z / STEP), 7));
			col[v] = c.r * jit;
			col[v + 1] = c.g * jit;
			col[v + 2] = c.b * jit;
			mat[w * 4] = wf;
			mat[w * 4 + 1] = wd;
			mat[w * 4 + 2] = wr;
			mat[w * 4 + 3] = t.r[k];
		}
	}
	const idx = new Uint16Array(RES * RES * 6);
	let p = 0;
	for (let j = 0; j < RES; j++) {
		for (let i = 0; i < RES; i++) {
			const v00 = j * n + i;
			const v10 = v00 + 1;
			const v01 = v00 + n;
			const v11 = v01 + 1;
			idx[p++] = v00;
			idx[p++] = v01;
			idx[p++] = v11;
			idx[p++] = v00;
			idx[p++] = v11;
			idx[p++] = v10;
		}
	}
	const g = new THREE.BufferGeometry();
	g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
	g.setAttribute('color', new THREE.BufferAttribute(col, 3));
	g.setAttribute('aTex', new THREE.BufferAttribute(tex, 2));
	g.setAttribute('aMat', new THREE.BufferAttribute(mat, 4));
	g.setIndex(new THREE.BufferAttribute(idx, 1));
	g.computeBoundingSphere();
	const m = new THREE.Mesh(g, ctx.mats.terrain);
	m.receiveShadow = true;
	return m;
}

const m4 = new THREE.Matrix4();
const q = new THREE.Quaternion();
const eu = new THREE.Euler();
const sc = new THREE.Vector3();
const ps = new THREE.Vector3();
const nrm = new THREE.Vector3();

function decor(ctx: Ctx, t: Tile) {
	const x0 = t.tx * TILE;
	const z0 = t.tz * TILE;
	const list = t.list as Int32Array;
	const sd = ctx.seed;

	// Conifères.
	const trees: THREE.Matrix4[] = [];
	const tint: THREE.Color[] = [];
	const tc = ctx.q.treeCell;
	const ck = Math.round(tc * 10);
	for (let gx = Math.floor(x0 / tc); gx <= Math.floor((x0 + TILE) / tc); gx++) {
		for (let gz = Math.floor(z0 / tc); gz <= Math.floor((z0 + TILE) / tc); gz++) {
			const h0 = hash(sd ^ 0x7ee, gx, gz, ck);
			const x = (gx + unit(h0)) * tc;
			const z = (gz + unit(hash(h0, 1))) * tc;
			if (x < x0 || x >= x0 + TILE || z < z0 || z >= z0 + TILE) continue;
			if (unit(hash(h0, 2)) > 0.95 * forest(sd, x, z)) continue;
			const y = sampleGrid(t.h, (x - x0) / STEP, (z - z0) / STEP, nrm);
			const slope = Math.sqrt(1 / (nrm.y * nrm.y) - 1);
			if (slope > 1.0) continue;
			if (ctx.terrain.clearance(x, z, list) < 0.6) continue;
			const s = 0.7 + 0.9 * unit(hash(h0, 3));
			const sxz = s * (0.85 + 0.3 * unit(hash(h0, 4)));
			q.setFromEuler(eu.set(0, unit(hash(h0, 5)) * Math.PI * 2, 0));
			m4.compose(ps.set(x, y - 0.2 - slope * 0.6, z), q, sc.set(sxz, s, sxz));
			trees.push(m4.clone());
			const u = unit(hash(h0, 6));
			tint.push(new THREE.Color(0.8 + 0.25 * u, 0.85 + 0.3 * u, 0.82 + 0.2 * unit(hash(h0, 7))));
		}
	}
	if (trees.length) {
		const im = new THREE.InstancedMesh(ctx.models.tree, ctx.mats.tree, trees.length);
		trees.forEach((m, i) => {
			im.setMatrixAt(i, m);
			im.setColorAt(i, tint[i]);
		});
		im.computeBoundingSphere();
		im.castShadow = true;
		im.receiveShadow = true;
		t.group.add(im);
	}

	// Rochers : surtout sur les pentes fortes, quelques-uns ailleurs.
	const rocks: THREE.Matrix4[] = [];
	const rtint: THREE.Color[] = [];
	const rc = ctx.q.rockCell;
	const rk = Math.round(rc * 10);
	for (let gx = Math.floor(x0 / rc); gx <= Math.floor((x0 + TILE) / rc); gx++) {
		for (let gz = Math.floor(z0 / rc); gz <= Math.floor((z0 + TILE) / rc); gz++) {
			const h0 = hash(sd ^ 0x50c, gx, gz, rk);
			const x = (gx + unit(h0)) * rc;
			const z = (gz + unit(hash(h0, 1))) * rc;
			if (x < x0 || x >= x0 + TILE || z < z0 || z >= z0 + TILE) continue;
			const y = sampleGrid(t.h, (x - x0) / STEP, (z - z0) / STEP, nrm);
			const slope = Math.sqrt(1 / (nrm.y * nrm.y) - 1);
			const u = unit(hash(h0, 2));
			if (!(slope > 0.7 ? u < 0.65 : u < 0.07)) continue;
			if (ctx.terrain.clearance(x, z, list) < 0.3) continue;
			const s = 0.45 + 1.6 * Math.pow(unit(hash(h0, 3)), 3);
			q.setFromEuler(eu.set((unit(hash(h0, 4)) - 0.5) * 0.6, unit(hash(h0, 5)) * Math.PI * 2, (unit(hash(h0, 6)) - 0.5) * 0.6));
			m4.compose(ps.set(x, y - 0.15 * s, z), q, sc.set(s, s, s));
			rocks.push(m4.clone());
			const g = 0.85 + 0.3 * unit(hash(h0, 7));
			rtint.push(new THREE.Color(g, g, g * 0.97));
		}
	}
	if (rocks.length) {
		const im = new THREE.InstancedMesh(ctx.models.rock, ctx.mats.rock, rocks.length);
		rocks.forEach((m, i) => {
			im.setMatrixAt(i, m);
			im.setColorAt(i, rtint[i]);
		});
		im.computeBoundingSphere();
		im.castShadow = true;
		im.receiveShadow = true;
		t.group.add(im);
	}
}

/** Étapes de construction d'une dalle. */
export function* buildTile(ctx: Ctx, t: Tile): Generator<void, void, void> {
	yield* heights(ctx, t);
	t.group.add(mesh(ctx, t));
	yield;
	decor(ctx, t);
	t.done = true;
}

export function disposeTile(t: Tile) {
	if (t.grassJob) t.grassJob.dead = true;
	t.grassJob = null;
	t.grass = null;
	t.group.traverse((o) => {
		if ((o as THREE.InstancedMesh).isInstancedMesh) (o as THREE.InstancedMesh).dispose();
		else if ((o as THREE.Mesh).isMesh) (o as THREE.Mesh).geometry.dispose();
	});
	t.group.clear();
	t.group.removeFromParent();
}
