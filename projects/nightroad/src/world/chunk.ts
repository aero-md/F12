// Morceau de route de CHUNK m : chaussée et accotements, marquage, glissières, balises, chevrons.
// Construit par étapes (générateur) pour étaler le travail sur plusieurs frames.
import * as THREE from 'three';
import { newRoadFrame } from '../core/util';
import type { Ctx } from './context';
import { barrier } from './models';
import { RAIL_OFF, RAIL_STEP, SKIRT_DROP, SKIRT_W } from './profile';
import { DS, S_START } from './track';

export const CHUNK = 100;

/** Période de la coordonnée longitudinale des textures (v = s modulo VP), multiple de toutes leurs périodes. */
const VP = 1024;
const C_AMBER = new THREE.Color(0xffa63a);
const C_WHITE = new THREE.Color(0xf2f2ee);

const frame = newRoadFrame();
const m4 = new THREE.Matrix4();
const vx = new THREE.Vector3();
const vy = new THREE.Vector3(0, 1, 0);
const vz = new THREE.Vector3();

export interface Chunk {
	k: number;
	s0: number;
	s1: number;
	group: THREE.Group;
	done: boolean;
}

/** Repère d'objet de bord de route : X = droite (horizontale), Y = haut, +Z vers la voiture qui arrive. */
function placeAt(ctx: Ctx, s: number, lateral: number, dy: number, flip = false): THREE.Matrix4 {
	const tr = ctx.track;
	tr.evalAt(s);
	const c = Math.cos(tr.eth);
	const sn = Math.sin(tr.eth);
	vx.set(-sn, 0, c);
	vz.set(-c, 0, -sn);
	if (flip) {
		vx.negate();
		vz.negate();
	}
	const edge = tr.ew / 2 + tr.egw;
	const latc = lateral < -edge ? -edge : lateral > edge ? edge : lateral;
	m4.makeBasis(vx, vy, vz);
	m4.setPosition(tr.ex - sn * lateral, tr.ey - latc * tr.eb + dy, tr.ez + c * lateral);
	return m4;
}

class Batch {
	pos: number[] = [];
	nor: number[] = [];
	/** Coordonnées de texture de la chaussée (voir materials.ts) : `size` composantes par sommet. */
	tex: number[] = [];
	idx: number[] = [];
	constructor(
		private texName = '',
		private texSize = 0,
	) {}
	vert(p: THREE.Vector3, n: THREE.Vector3, ...t: number[]) {
		this.pos.push(p.x, p.y, p.z);
		this.nor.push(n.x, n.y, n.z);
		for (let i = 0; i < this.texSize; i++) this.tex.push(t[i]);
		return this.pos.length / 3 - 1;
	}
	build(): THREE.BufferGeometry {
		const g = new THREE.BufferGeometry();
		g.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3));
		if (this.nor.length) g.setAttribute('normal', new THREE.Float32BufferAttribute(this.nor, 3));
		if (this.texSize) g.setAttribute(this.texName, new THREE.Float32BufferAttribute(this.tex, this.texSize));
		g.setIndex(this.idx);
		g.computeBoundingSphere();
		return g;
	}
}

/** Origine de v pour un morceau : multiple de VP, pour que v reste petit (précision) et continu. */
const vBase = (c: Chunk) => Math.floor(c.s0 / VP) * VP;

const P = new THREE.Vector3();
const N = new THREE.Vector3();

/** Point de surface de la chaussée (plan du dévers prolongé) au latéral l, + dy le long de up. */
function surf(l: number, dy: number): THREE.Vector3 {
	return P.copy(frame.position).addScaledVector(frame.right, l).addScaledVector(frame.up, dy);
}

function ribbon(ctx: Ctx, c: Chunk): THREE.Mesh {
	const tr = ctx.track;
	// aRoad = (latéral, v, demi-largeur revêtue, bord de l'accotement) : le shader choisit asphalte,
	// gravier ou rampe, place traces de roues, rustines et bords effrités.
	const b = new Batch('aRoad', 4);
	const rows = Math.round((c.s1 - c.s0) / DS) + 1;
	const v0 = vBase(c);
	for (let r = 0; r < rows; r++) {
		const s = c.s0 + r * DS;
		tr.frame(s, frame);
		const w2 = frame.width / 2;
		const edge = w2 + tr.egw;
		// Rampe de SKIRT_W au-delà de l'accotement : groundAt rend max(rampe, terrain), comme le GPU.
		const L = [-edge - SKIRT_W, -edge, -w2, w2, edge, edge + SKIRT_W];
		const D = [-SKIRT_DROP, 0, 0, 0, 0, -SKIRT_DROP];
		for (let q = 0; q < 5; q++) {
			for (const e of [q, q + 1]) {
				const skirt = q === 0 || q === 4;
				const n = skirt ? N.copy(frame.right).multiplyScalar((Math.sign(L[q === 0 ? 0 : 5]) * SKIRT_DROP) / SKIRT_W).add(frame.up).normalize() : frame.up;
				b.vert(surf(L[e], D[e]), n, L[e], s - v0, w2, edge);
			}
		}
		if (r > 0) {
			for (let q = 0; q < 5; q++) {
				const a = (r - 1) * 10 + 2 * q;
				b.idx.push(a, a + 1, a + 10, a + 1, a + 11, a + 10);
			}
		}
	}
	const mesh = new THREE.Mesh(b.build(), ctx.mats.road);
	mesh.receiveShadow = true;
	return mesh;
}

function strip(ctx: Ctx, b: Batch, sa: number, sb: number, lat: number, half: number, v0: number) {
	const tr = ctx.track;
	const n = Math.max(1, Math.ceil((sb - sa) / 1.5));
	const base = b.pos.length / 3;
	for (let i = 0; i <= n; i++) {
		const s = sa + ((sb - sa) * i) / n;
		tr.frame(s, frame);
		b.vert(surf(lat - half, 0.006), frame.up, lat - half, s - v0);
		b.vert(surf(lat + half, 0.006), frame.up, lat + half, s - v0);
		if (i > 0) {
			const a = base + (i - 1) * 2;
			b.idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
		}
	}
}

function markings(ctx: Ctx, c: Chunk): THREE.Mesh {
	const tr = ctx.track;
	// aPaint = (latéral, v) : usure de la peinture.
	const b = new Batch('aPaint', 2);
	const v0 = vBase(c);
	// Lignes de rive continues, à 0,22 m du bord, rangée par rangée (suivent la largeur).
	for (const side of [-1, 1]) {
		const base = b.pos.length / 3;
		const rows = Math.round((c.s1 - c.s0) / DS) + 1;
		for (let r = 0; r < rows; r++) {
			const s = c.s0 + r * DS;
			tr.frame(s, frame);
			const l = side * (frame.width / 2 - 0.22);
			b.vert(surf(l - 0.06, 0.006), frame.up, l - 0.06, s - v0);
			b.vert(surf(l + 0.06, 0.006), frame.up, l + 0.06, s - v0);
			if (r > 0) {
				const a = base + (r - 1) * 2;
				b.idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
			}
		}
	}
	// Axe discontinu (3 m / 7 m), absent sous 5,5 m de large.
	for (let sd = Math.ceil(Math.max(0, c.s0) / 10) * 10; sd < c.s1; sd += 10) {
		tr.evalAt(sd + 1.5);
		if (tr.ew < 5.5) continue;
		strip(ctx, b, sd, sd + 3, 0, 0.06, v0);
	}
	return new THREE.Mesh(b.build(), ctx.mats.marking);
}

function instanced(geo: THREE.BufferGeometry, mat: THREE.Material, mats: THREE.Matrix4[], colors?: THREE.Color[]): THREE.InstancedMesh {
	const im = new THREE.InstancedMesh(geo, mat, mats.length);
	for (let i = 0; i < mats.length; i++) {
		im.setMatrixAt(i, mats[i]);
		if (colors) im.setColorAt(i, colors[i]);
	}
	im.instanceMatrix.needsUpdate = true;
	im.computeBoundingSphere();
	im.castShadow = true;
	return im;
}

function rails(ctx: Ctx, c: Chunk) {
	const tr = ctx.track;
	const pf = ctx.profile;
	const pos: number[] = [];
	const posts: THREE.Matrix4[] = [];
	const refl: THREE.Matrix4[] = [];
	const reflC: THREE.Color[] = [];
	const n0 = Math.ceil(Math.max(0, c.s0) / RAIL_STEP);
	const n1 = Math.floor(c.s1 / RAIL_STEP);
	const prof = (s: number, side: number, down: boolean, out: number[]) => {
		tr.evalAt(s);
		const sn = Math.sin(tr.eth);
		const cs = Math.cos(tr.eth);
		const edge = tr.ew / 2 + tr.egw;
		const yb = tr.ey - side * edge * tr.eb;
		const l = side * (edge + RAIL_OFF);
		const lm = l - side * 0.1;
		const x = tr.ex - sn * l;
		const z = tr.ez + cs * l;
		const xm = tr.ex - sn * lm;
		const zm = tr.ez + cs * lm;
		if (down) out.push(x, yb - 0.05, z, x, yb - 0.05, z, x, yb - 0.05, z);
		else out.push(x, yb + 0.75, z, xm, yb + 0.6, zm, x, yb + 0.45, z);
	};
	const A: number[] = [];
	const B: number[] = [];
	const quad = (a: number[], b: number[]) => {
		for (const [i, j] of [
			[0, 1],
			[1, 2],
		]) {
			const p0 = a.slice(i * 3, i * 3 + 3);
			const p1 = a.slice(j * 3, j * 3 + 3);
			const q0 = b.slice(i * 3, i * 3 + 3);
			const q1 = b.slice(j * 3, j * 3 + 3);
			pos.push(...p0, ...p1, ...q0, ...p1, ...q1, ...q0);
		}
	};
	for (const side of [-1, 1]) {
		for (let n = n0; n <= n1; n++) {
			const here = pf.railAt(n, side);
			if (here) {
				posts.push(placeAt(ctx, n * RAIL_STEP, side * (tr.ew / 2 + tr.egw + RAIL_OFF + 0.06), 0).clone());
				if (n % 5 === 0) {
					refl.push(m4.clone());
					reflC.push(side > 0 ? C_AMBER : C_WHITE);
				}
			}
			if (n === n1) break;
			const next = pf.railAt(n + 1, side);
			if (!here && !next) continue;
			A.length = 0;
			B.length = 0;
			const s = n * RAIL_STEP;
			if (here && next) {
				prof(s, side, false, A);
				prof(s + RAIL_STEP, side, false, B);
			} else if (here) {
				prof(s, side, false, A);
				prof(s + RAIL_STEP * 0.75, side, true, B);
			} else {
				prof(s + RAIL_STEP * 0.25, side, true, A);
				prof(s + RAIL_STEP, side, false, B);
			}
			quad(A, B);
		}
	}
	if (pos.length) {
		const g = new THREE.BufferGeometry();
		g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
		g.computeBoundingSphere();
		const mesh = new THREE.Mesh(g, ctx.mats.rail);
		mesh.castShadow = true;
		mesh.receiveShadow = true;
		c.group.add(mesh);
	}
	if (posts.length) c.group.add(instanced(ctx.models.railPost, ctx.mats.rail, posts));
	if (refl.length) c.group.add(instanced(ctx.models.railReflector, ctx.mats.reflector, refl, reflC));
}

function furniture(ctx: Ctx, c: Chunk) {
	const tr = ctx.track;
	const pf = ctx.profile;
	// Balises tous les 50 m, tous les 25 m dans les courbes ; pas là où il y a une glissière.
	const posts: THREE.Matrix4[] = [];
	const refl: THREE.Matrix4[] = [];
	const reflC: THREE.Color[] = [];
	for (let s = Math.ceil(Math.max(5, c.s0) / 25) * 25; s < c.s1; s += 25) {
		const n = Math.round(s / 25);
		if (n % 2 && Math.abs(tr.kappaAt(s)) < 1 / 100) continue;
		for (const side of [-1, 1]) {
			if (pf.rail(s, side)) continue;
			tr.evalAt(s);
			const m = placeAt(ctx, s, side * (tr.ew / 2 + tr.egw + 0.35), 0).clone();
			posts.push(m);
			refl.push(m);
			reflC.push(side > 0 ? C_AMBER : C_WHITE);
		}
	}
	if (posts.length) {
		c.group.add(instanced(ctx.models.post, ctx.mats.post, posts));
		c.group.add(instanced(ctx.models.postReflector, ctx.mats.reflector, refl, reflC));
	}

	// Chevrons à l'extérieur des épingles.
	const boards: THREE.Matrix4[] = [];
	let sign = 0;
	for (const h of tr.hairpins) {
		if (h.s1 < c.s0 - 10 || h.s0 > c.s1 + 10) continue;
		const len = h.s1 - h.s0;
		const n = Math.max(3, Math.min(6, Math.round(len / 8)));
		for (let i = 0; i < n; i++) {
			const s = h.s0 + 4 + ((len - 8) * i) / (n - 1);
			if (s < c.s0 || s >= c.s1) continue;
			tr.evalAt(s);
			boards.push(placeAt(ctx, s, -h.sign * (tr.ew / 2 + tr.egw + 0.9), 0).clone());
			sign = h.sign;
		}
	}
	if (boards.length) {
		c.group.add(instanced(ctx.models.board, ctx.mats.board, boards));
		c.group.add(instanced(sign > 0 ? ctx.models.chevronR : ctx.models.chevronL, ctx.mats.chevron, boards));
	}

	// Cul-de-sac : barrière en travers, juste derrière le départ.
	if (c.k === 0) {
		const s = S_START + 1.5;
		tr.evalAt(s);
		const w = 2 * (tr.ew / 2 + tr.egw + 0.4);
		const geo = barrier(w);
		const mesh = new THREE.Mesh(geo, ctx.mats.barrier);
		placeAt(ctx, s, 0, 0, true).decompose(mesh.position, mesh.quaternion, mesh.scale);
		mesh.castShadow = true;
		c.group.add(mesh);
	}
}

export function createChunk(k: number): Chunk {
	const group = new THREE.Group();
	group.name = `road#${k}`;
	return { k, s0: k === 0 ? S_START : k * CHUNK, s1: (k + 1) * CHUNK, group, done: false };
}

/** Étapes de construction ; chaque `yield` rend la main au planificateur. */
export function* buildChunk(ctx: Ctx, c: Chunk): Generator<void, void, void> {
	ctx.track.ensure(c.s1 + 50);
	c.group.add(ribbon(ctx, c));
	c.group.add(markings(ctx, c));
	yield;
	rails(ctx, c);
	yield;
	furniture(ctx, c);
	c.done = true;
}

export function disposeChunk(c: Chunk) {
	c.group.traverse((o) => {
		const m = o as THREE.Mesh;
		if (!m.isMesh) return;
		if ((o as THREE.InstancedMesh).isInstancedMesh) (o as THREE.InstancedMesh).dispose();
		else if (m.geometry) m.geometry.dispose();
	});
	c.group.removeFromParent();
}
