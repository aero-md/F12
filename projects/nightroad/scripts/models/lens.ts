// Glaces d'optiques prises sur la caisse elle-même : la région lisse autour d'un point graine,
// bordée par les arêtes vives du cerclage, décollée de quelques mm le long des normales. Elle
// épouse exactement la forme et la courbure modelées par l'auteur (une amande qui s'enroule sur
// l'aile, un bloc d'angle…), là où une bande lancée sur une grille ne fait qu'approcher.
// Hors ligne seulement (scripts/models), sur la caisse simplifiée.
import * as THREE from 'three';

type V3 = readonly [number, number, number];

export interface LensSpec {
	/** Origine et direction du rayon graine, côté droit (x > 0), repère voiture. */
	from: V3;
	dir: V3;
	/** Angle maximal (°) entre deux faces voisines de la glace : l'arête du cerclage arrête la région. */
	crease: number;
	/** Boîte qui borne la région, côté droit. */
	min: V3;
	max: V3;
}

/** Triangles à plat, 9 nombres par triangle, dans l'ordre de la caisse (face vers l'extérieur). */
export type Tris = number[];

export class Surface {
	private readonly pos: ArrayLike<number>;
	private readonly idx: ArrayLike<number>;
	/** Sommet soudé (position confondue) de chaque sommet. */
	private readonly weld: Uint32Array;
	private readonly nrm: Float32Array;
	private readonly cen: Float32Array;
	private readonly edges = new Map<number, number[]>();
	private readonly ray = new THREE.Raycaster();

	constructor(private readonly mesh: THREE.Mesh) {
		const g = mesh.geometry;
		this.pos = g.getAttribute('position').array;
		this.idx = g.getIndex()!.array;
		const nv = this.pos.length / 3;
		const nf = this.idx.length / 3;
		this.weld = new Uint32Array(nv);
		const first = new Map<string, number>();
		for (let i = 0; i < nv; i++) {
			const k = `${Math.round(this.pos[i * 3] * 1e5)},${Math.round(this.pos[i * 3 + 1] * 1e5)},${Math.round(this.pos[i * 3 + 2] * 1e5)}`;
			const f = first.get(k);
			if (f === undefined) first.set(k, i);
			this.weld[i] = f ?? i;
		}
		this.nrm = new Float32Array(nf * 3);
		this.cen = new Float32Array(nf * 3);
		const a = new THREE.Vector3();
		const b = new THREE.Vector3();
		const c = new THREE.Vector3();
		for (let t = 0; t < nf; t++) {
			this.vertex(this.idx[t * 3], a);
			this.vertex(this.idx[t * 3 + 1], b);
			this.vertex(this.idx[t * 3 + 2], c);
			c.sub(a);
			b.sub(a);
			const n = b.clone().cross(c).normalize();
			this.nrm.set([n.x, n.y, n.z], t * 3);
			this.vertex(this.idx[t * 3 + 1], b);
			this.vertex(this.idx[t * 3 + 2], c);
			this.cen.set([(a.x + b.x + c.x) / 3, (a.y + b.y + c.y) / 3, (a.z + b.z + c.z) / 3], t * 3);
			for (let e = 0; e < 3; e++) {
				const key = this.edgeKey(t, e);
				const l = this.edges.get(key);
				if (l) l.push(t);
				else this.edges.set(key, [t]);
			}
		}
	}

	private vertex(i: number, out: THREE.Vector3) {
		return out.set(this.pos[i * 3], this.pos[i * 3 + 1], this.pos[i * 3 + 2]);
	}

	private edgeKey(t: number, e: number) {
		const u = this.weld[this.idx[t * 3 + e]];
		const w = this.weld[this.idx[t * 3 + ((e + 1) % 3)]];
		const n = this.weld.length;
		return u < w ? u * n + w : w * n + u;
	}

	/** Faces de la glace, côté droit (`side` = 1) ou gauche (-1, graine et boîte en miroir). */
	lens(spec: LensSpec, side: 1 | -1): number[] {
		const s = side;
		this.ray.set(new THREE.Vector3(spec.from[0] * s, spec.from[1], spec.from[2]), new THREE.Vector3(spec.dir[0] * s, spec.dir[1], spec.dir[2]).normalize());
		const hit = this.ray.intersectObject(this.mesh, false)[0];
		if (!hit || hit.faceIndex == null) throw new Error(`glace introuvable depuis (${spec.from.join(', ')})`);
		const x0 = s > 0 ? spec.min[0] : -spec.max[0];
		const x1 = s > 0 ? spec.max[0] : -spec.min[0];
		const inBox = (t: number) => {
			const x = this.cen[t * 3];
			const y = this.cen[t * 3 + 1];
			const z = this.cen[t * 3 + 2];
			return x >= x0 && x <= x1 && y >= spec.min[1] && y <= spec.max[1] && z >= spec.min[2] && z <= spec.max[2];
		};
		const cos = Math.cos((spec.crease * Math.PI) / 180);
		const seen = new Set<number>([hit.faceIndex]);
		const queue = [hit.faceIndex];
		while (queue.length) {
			const t = queue.pop() as number;
			for (let e = 0; e < 3; e++) {
				for (const o of this.edges.get(this.edgeKey(t, e)) ?? []) {
					if (seen.has(o) || !inBox(o)) continue;
					const dot = this.nrm[t * 3] * this.nrm[o * 3] + this.nrm[t * 3 + 1] * this.nrm[o * 3 + 1] + this.nrm[t * 3 + 2] * this.nrm[o * 3 + 2];
					if (dot < cos) continue;
					seen.add(o);
					queue.push(o);
				}
			}
		}
		return [...seen].sort((a, b) => a - b);
	}

	/** Triangles des faces, décollés de `lift` le long des normales lissées sur la région. */
	tris(faces: readonly number[], lift: number): Tris {
		const normals = new Map<number, THREE.Vector3>();
		const a = new THREE.Vector3();
		const b = new THREE.Vector3();
		const c = new THREE.Vector3();
		for (const t of faces) {
			this.vertex(this.idx[t * 3], a);
			this.vertex(this.idx[t * 3 + 1], b);
			this.vertex(this.idx[t * 3 + 2], c);
			// Normale pondérée par l'aire.
			const n = b.sub(a).cross(c.sub(a));
			for (let e = 0; e < 3; e++) {
				const w = this.weld[this.idx[t * 3 + e]];
				const acc = normals.get(w);
				if (acc) acc.add(n);
				else normals.set(w, n.clone());
			}
		}
		for (const n of normals.values()) n.normalize();
		const out: Tris = [];
		for (const t of faces) {
			for (let e = 0; e < 3; e++) {
				const i = this.idx[t * 3 + e];
				const n = normals.get(this.weld[i]) as THREE.Vector3;
				this.vertex(i, a).addScaledVector(n, lift);
				out.push(a.x, a.y, a.z);
			}
		}
		return out;
	}
}

/** Coupe des triangles par le plan n·p = d : `pos` du côté n·p ≥ d, `neg` de l'autre. */
export function clip(t: Tris, n: V3, d: number): { pos: Tris; neg: Tris } {
	const pos: Tris = [];
	const neg: Tris = [];
	const side = (i: number) => n[0] * t[i] + n[1] * t[i + 1] + n[2] * t[i + 2] - d;
	const lerp = (i: number, j: number, k: number) => [t[i] + (t[j] - t[i]) * k, t[i + 1] + (t[j + 1] - t[i + 1]) * k, t[i + 2] + (t[j + 2] - t[i + 2]) * k];
	for (let f = 0; f < t.length; f += 9) {
		const polys: [number[][], number[][]] = [[], []];
		for (let e = 0; e < 3; e++) {
			const i = f + e * 3;
			const j = f + ((e + 1) % 3) * 3;
			const si = side(i);
			const sj = side(j);
			const p = [t[i], t[i + 1], t[i + 2]];
			if (si >= 0) polys[0].push(p);
			else polys[1].push(p);
			if ((si >= 0) !== (sj >= 0)) {
				const q = lerp(i, j, si / (si - sj));
				polys[0].push(q);
				polys[1].push(q);
			}
		}
		for (const [poly, into] of [
			[polys[0], pos],
			[polys[1], neg],
		] as const) {
			// Éventail : garde l'ordre des sommets, donc l'orientation.
			for (let k = 1; k + 1 < poly.length; k++) into.push(...poly[0], ...poly[k], ...poly[k + 1]);
		}
	}
	return { pos, neg };
}

export function toGeometry(t: Tris): THREE.BufferGeometry {
	const g = new THREE.BufferGeometry();
	g.setAttribute('position', new THREE.Float32BufferAttribute(t, 3));
	g.setIndex(Array.from({ length: t.length / 3 }, (_, i) => i));
	g.computeVertexNormals();
	return g;
}

/** Barycentre (pondéré par l'aire) des triangles tournés vers `facing` (cosinus ≥ `minDot`). */
export function centroid(t: Tris, facing?: V3, minDot = 0.5): THREE.Vector3 {
	const sum = new THREE.Vector3();
	let area = 0;
	const a = new THREE.Vector3();
	const b = new THREE.Vector3();
	const c = new THREE.Vector3();
	for (let f = 0; f < t.length; f += 9) {
		a.fromArray(t, f);
		b.fromArray(t, f + 3);
		c.fromArray(t, f + 6);
		const n = b.clone().sub(a).cross(c.clone().sub(a));
		const s = n.length() / 2;
		if (s < 1e-12) continue;
		if (facing && (n.x * facing[0] + n.y * facing[1] + n.z * facing[2]) / (2 * s) < minDot) continue;
		sum.addScaledVector(a.add(b).add(c), s / 3);
		area += s;
	}
	if (area === 0) throw new Error('glace vide');
	return sum.divideScalar(area);
}
