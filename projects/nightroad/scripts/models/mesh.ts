// Outils de maillage pour la conversion STL → GLB, sans dépendance : lecture STL, soudure des
// sommets, simplification par quadriques (Garland & Heckbert), compactage.

export interface IndexedMesh {
	positions: Float32Array;
	indices: Uint32Array;
}

/** Triangles d'un STL binaire, 9 flottants par triangle (les normales du fichier sont ignorées). */
export function readStl(bytes: Uint8Array): Float32Array {
	const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
	const n = dv.getUint32(80, true);
	if (84 + n * 50 !== bytes.byteLength) throw new Error('STL binaire attendu');
	const out = new Float32Array(n * 9);
	for (let i = 0; i < n; i++) {
		const o = 84 + i * 50 + 12;
		for (let k = 0; k < 9; k++) out[i * 9 + k] = dv.getFloat32(o + k * 4, true);
	}
	return out;
}

/** Soude les sommets confondus (à `eps` près) et retire les triangles dégénérés. */
export function weld(tris: Float32Array, eps = 1e-5): IndexedMesh {
	const map = new Map<string, number>();
	const pos: number[] = [];
	const idx: number[] = [];
	const inv = 1 / eps;
	const tri = [0, 0, 0];
	for (let t = 0; t < tris.length / 9; t++) {
		for (let k = 0; k < 3; k++) {
			const o = t * 9 + k * 3;
			const key = `${Math.round(tris[o] * inv)},${Math.round(tris[o + 1] * inv)},${Math.round(tris[o + 2] * inv)}`;
			let v = map.get(key);
			if (v === undefined) {
				v = pos.length / 3;
				pos.push(tris[o], tris[o + 1], tris[o + 2]);
				map.set(key, v);
			}
			tri[k] = v;
		}
		if (tri[0] !== tri[1] && tri[1] !== tri[2] && tri[0] !== tri[2]) idx.push(tri[0], tri[1], tri[2]);
	}
	return { positions: new Float32Array(pos), indices: new Uint32Array(idx) };
}

/* ── Tas binaire minimal (coût croissant) ──────────────────────────────────── */

class Heap<T extends { cost: number }> {
	private a: T[] = [];
	get size() {
		return this.a.length;
	}
	push(x: T) {
		const a = this.a;
		a.push(x);
		let i = a.length - 1;
		while (i > 0) {
			const p = (i - 1) >> 1;
			if (a[p].cost <= a[i].cost) break;
			[a[p], a[i]] = [a[i], a[p]];
			i = p;
		}
	}
	pop(): T | undefined {
		const a = this.a;
		if (!a.length) return undefined;
		const top = a[0];
		const last = a.pop() as T;
		if (a.length) {
			a[0] = last;
			let i = 0;
			for (;;) {
				const l = i * 2 + 1;
				const r = l + 1;
				let m = i;
				if (l < a.length && a[l].cost < a[m].cost) m = l;
				if (r < a.length && a[r].cost < a[m].cost) m = r;
				if (m === i) break;
				[a[m], a[i]] = [a[i], a[m]];
				i = m;
			}
		}
		return top;
	}
}

interface Collapse {
	cost: number;
	a: number;
	b: number;
	va: number;
	vb: number;
	x: number;
	y: number;
	z: number;
}

/**
 * Simplifie jusqu'à `target` triangles par effondrement d'arêtes au moindre coût quadrique.
 * Refuse les effondrements qui retournent une face ou rendent le maillage non manifold.
 */
export function simplify(mesh: IndexedMesh, target: number): IndexedMesh {
	const nv = mesh.positions.length / 3;
	const P = Float64Array.from(mesh.positions);
	const F = Int32Array.from(mesh.indices);
	const nf = F.length / 3;
	if (nf <= target) return mesh;
	const faceAlive = new Uint8Array(nf).fill(1);
	const vAlive = new Uint8Array(nv).fill(1);
	const ver = new Uint32Array(nv);
	const Q = new Float64Array(nv * 10);
	const vf: number[][] = Array.from({ length: nv }, () => []);

	const addQ = (v: number, a: number, b: number, c: number, d: number, w: number) => {
		const q = v * 10;
		Q[q] += w * a * a;
		Q[q + 1] += w * a * b;
		Q[q + 2] += w * a * c;
		Q[q + 3] += w * a * d;
		Q[q + 4] += w * b * b;
		Q[q + 5] += w * b * c;
		Q[q + 6] += w * b * d;
		Q[q + 7] += w * c * c;
		Q[q + 8] += w * c * d;
		Q[q + 9] += w * d * d;
	};
	const normal = (i: number, j: number, k: number, out: number[]) => {
		const ax = P[j * 3] - P[i * 3];
		const ay = P[j * 3 + 1] - P[i * 3 + 1];
		const az = P[j * 3 + 2] - P[i * 3 + 2];
		const bx = P[k * 3] - P[i * 3];
		const by = P[k * 3 + 1] - P[i * 3 + 1];
		const bz = P[k * 3 + 2] - P[i * 3 + 2];
		out[0] = ay * bz - az * by;
		out[1] = az * bx - ax * bz;
		out[2] = ax * by - ay * bx;
	};

	const n3 = [0, 0, 0];
	const edgeCount = new Map<number, number>();
	const locked = new Uint8Array(nv);
	for (let f = 0; f < nf; f++) {
		const i = F[f * 3];
		const j = F[f * 3 + 1];
		const k = F[f * 3 + 2];
		normal(i, j, k, n3);
		const len = Math.hypot(n3[0], n3[1], n3[2]);
		if (len > 0) {
			const a = n3[0] / len;
			const b = n3[1] / len;
			const c = n3[2] / len;
			const d = -(a * P[i * 3] + b * P[i * 3 + 1] + c * P[i * 3 + 2]);
			for (const v of [i, j, k]) addQ(v, a, b, c, d, len / 2);
		}
		vf[i].push(f);
		vf[j].push(f);
		vf[k].push(f);
		for (const [u, w] of [
			[i, j],
			[j, k],
			[k, i],
		]) {
			const key = u < w ? u * nv + w : w * nv + u;
			edgeCount.set(key, (edgeCount.get(key) ?? 0) + 1);
		}
	}
	// Bords libres (frontières entre matériaux) : sommets verrouillés, pour que les deux côtés
	// gardent exactement la même couture ; plan perpendiculaire très pondéré en prime.
	for (let f = 0; f < nf; f++) {
		const tri = [F[f * 3], F[f * 3 + 1], F[f * 3 + 2]];
		normal(tri[0], tri[1], tri[2], n3);
		for (let e = 0; e < 3; e++) {
			const u = tri[e];
			const w = tri[(e + 1) % 3];
			const key = u < w ? u * nv + w : w * nv + u;
			if (edgeCount.get(key) !== 1) continue;
			locked[u] = locked[w] = 1;
			const ex = P[w * 3] - P[u * 3];
			const ey = P[w * 3 + 1] - P[u * 3 + 1];
			const ez = P[w * 3 + 2] - P[u * 3 + 2];
			let a = ey * n3[2] - ez * n3[1];
			let b = ez * n3[0] - ex * n3[2];
			let c = ex * n3[1] - ey * n3[0];
			const len = Math.hypot(a, b, c);
			if (len === 0) continue;
			a /= len;
			b /= len;
			c /= len;
			const d = -(a * P[u * 3] + b * P[u * 3 + 1] + c * P[u * 3 + 2]);
			const w8 = 1000 * Math.hypot(ex, ey, ez) ** 2;
			addQ(u, a, b, c, d, w8);
			addQ(w, a, b, c, d, w8);
		}
	}

	const err = (q: number, x: number, y: number, z: number) =>
		Q[q] * x * x + 2 * Q[q + 1] * x * y + 2 * Q[q + 2] * x * z + 2 * Q[q + 3] * x +
		Q[q + 4] * y * y + 2 * Q[q + 5] * y * z + 2 * Q[q + 6] * y +
		Q[q + 7] * z * z + 2 * Q[q + 8] * z + Q[q + 9];
	const sumErr = (a: number, b: number, x: number, y: number, z: number) => err(a * 10, x, y, z) + err(b * 10, x, y, z);

	const heap = new Heap<Collapse>();
	const pushEdge = (a0: number, b0: number) => {
		if (locked[a0] && locked[b0]) return;
		// Le sommet verrouillé survit, à sa place.
		const a = locked[b0] ? b0 : a0;
		const b = a === a0 ? b0 : a0;
		let best = Infinity;
		let bx = 0;
		let by = 0;
		let bz = 0;
		const cand = locked[a]
			? [[P[a * 3], P[a * 3 + 1], P[a * 3 + 2]]]
			: [
					[P[a * 3], P[a * 3 + 1], P[a * 3 + 2]],
					[P[b * 3], P[b * 3 + 1], P[b * 3 + 2]],
					[(P[a * 3] + P[b * 3]) / 2, (P[a * 3 + 1] + P[b * 3 + 1]) / 2, (P[a * 3 + 2] + P[b * 3 + 2]) / 2],
				];
		for (const [x, y, z] of cand) {
			const e = sumErr(a, b, x, y, z);
			if (e < best) {
				best = e;
				bx = x;
				by = y;
				bz = z;
			}
		}
		heap.push({ cost: best, a, b, va: ver[a], vb: ver[b], x: bx, y: by, z: bz });
	};
	for (const key of edgeCount.keys()) pushEdge(Math.floor(key / nv), key % nv);

	const neighbors = (v: number, out: Set<number>) => {
		out.clear();
		for (const f of vf[v]) {
			if (!faceAlive[f]) continue;
			for (let k = 0; k < 3; k++) if (F[f * 3 + k] !== v) out.add(F[f * 3 + k]);
		}
		return out;
	};
	const na = new Set<number>();
	const nb = new Set<number>();
	const before = [0, 0, 0];
	const after = [0, 0, 0];
	const flips = (v: number, other: number, x: number, y: number, z: number) => {
		for (const f of vf[v]) {
			if (!faceAlive[f]) continue;
			const i = F[f * 3];
			const j = F[f * 3 + 1];
			const k = F[f * 3 + 2];
			if (i === other || j === other || k === other) continue;
			normal(i, j, k, before);
			const sx = P[v * 3];
			const sy = P[v * 3 + 1];
			const sz = P[v * 3 + 2];
			P[v * 3] = x;
			P[v * 3 + 1] = y;
			P[v * 3 + 2] = z;
			normal(i, j, k, after);
			P[v * 3] = sx;
			P[v * 3 + 1] = sy;
			P[v * 3 + 2] = sz;
			const lb = Math.hypot(before[0], before[1], before[2]);
			const la = Math.hypot(after[0], after[1], after[2]);
			if (la < 1e-12 || (before[0] * after[0] + before[1] * after[1] + before[2] * after[2]) / (lb * la + 1e-30) < 0.25) return true;
		}
		return false;
	};

	let alive = nf;
	while (alive > target) {
		const e = heap.pop();
		if (!e) break;
		const { a, b } = e;
		if (!vAlive[a] || !vAlive[b] || ver[a] !== e.va || ver[b] !== e.vb) continue;
		// Condition de lien : au plus deux voisins communs (arête intérieure manifold).
		neighbors(a, na);
		neighbors(b, nb);
		let common = 0;
		for (const n of na) if (nb.has(n)) common++;
		if (common > 2) continue;
		if (flips(a, b, e.x, e.y, e.z) || flips(b, a, e.x, e.y, e.z)) continue;

		P[a * 3] = e.x;
		P[a * 3 + 1] = e.y;
		P[a * 3 + 2] = e.z;
		const merged: number[] = [];
		for (const f of vf[a]) if (faceAlive[f]) merged.push(f);
		for (const f of vf[b]) {
			if (!faceAlive[f]) continue;
			const o = f * 3;
			if (F[o] === a || F[o + 1] === a || F[o + 2] === a) {
				faceAlive[f] = 0;
				alive--;
				continue;
			}
			for (let k = 0; k < 3; k++) if (F[o + k] === b) F[o + k] = a;
			merged.push(f);
		}
		vf[a] = merged.filter((f) => faceAlive[f]);
		vf[b] = [];
		for (let k = 0; k < 10; k++) Q[a * 10 + k] += Q[b * 10 + k];
		vAlive[b] = 0;
		ver[a]++;
		for (const n of neighbors(a, na)) pushEdge(a, n);
	}

	// Compactage.
	const remap = new Int32Array(nv).fill(-1);
	const pos: number[] = [];
	const idx: number[] = [];
	for (let f = 0; f < nf; f++) {
		if (!faceAlive[f]) continue;
		for (let k = 0; k < 3; k++) {
			const v = F[f * 3 + k];
			if (remap[v] < 0) {
				remap[v] = pos.length / 3;
				pos.push(P[v * 3], P[v * 3 + 1], P[v * 3 + 2]);
			}
			idx.push(remap[v]);
		}
	}
	return { positions: new Float32Array(pos), indices: new Uint32Array(idx) };
}

/** Triangles (indices) dont le prédicat est vrai, en maillage compact. */
export function subset(mesh: IndexedMesh, keep: (tri: number) => boolean): IndexedMesh {
	const nv = mesh.positions.length / 3;
	const remap = new Int32Array(nv).fill(-1);
	const pos: number[] = [];
	const idx: number[] = [];
	for (let t = 0; t < mesh.indices.length / 3; t++) {
		if (!keep(t)) continue;
		for (let k = 0; k < 3; k++) {
			const v = mesh.indices[t * 3 + k];
			if (remap[v] < 0) {
				remap[v] = pos.length / 3;
				pos.push(mesh.positions[v * 3], mesh.positions[v * 3 + 1], mesh.positions[v * 3 + 2]);
			}
			idx.push(remap[v]);
		}
	}
	return { positions: new Float32Array(pos), indices: new Uint32Array(idx) };
}

/** Concatène des maillages. */
export function concat(meshes: IndexedMesh[]): IndexedMesh {
	let nv = 0;
	let ni = 0;
	for (const m of meshes) {
		nv += m.positions.length;
		ni += m.indices.length;
	}
	const positions = new Float32Array(nv);
	const indices = new Uint32Array(ni);
	let ov = 0;
	let oi = 0;
	for (const m of meshes) {
		positions.set(m.positions, ov);
		for (let i = 0; i < m.indices.length; i++) indices[oi + i] = m.indices[i] + ov / 3;
		ov += m.positions.length;
		oi += m.indices.length;
	}
	return { positions, indices };
}
