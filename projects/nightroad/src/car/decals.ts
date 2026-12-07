// « Décalcomanies » posées sur une caisse par lancer de rayons : optiques, calandre, plaque…
// Une bande est décrite par un chemin de rayons horizontaux (u le long du tour de la voiture) et
// par sa hauteur basse/haute en chaque point ; la géométrie épouse la caisse à quelques mm près.
// Sert à la low-poly (model.ts) et, hors ligne, aux modèles GLB (scripts/models).
import * as THREE from 'three';

/** Rayon horizontal en plan pour un paramètre u : origine o, direction d. */
export type RayPath = (u: number, y: number, o: THREE.Vector3, d: THREE.Vector3) => void;

/**
 * Chemin qui longe une extrémité de la voiture : face plate (|x| ≤ flat), quart de cercle autour de
 * (flat, cz), puis le flanc. `end` = -1 avant, +1 arrière. u ≈ abscisse le long du tour.
 */
export function cornerPath(end: -1 | 1, flat: number, cz: number, radius: number): RayPath {
	const arc = (radius * Math.PI) / 2;
	const far = 5;
	return (u, y, o, d) => {
		if (u <= flat) {
			o.set(u, y, cz + end * far);
			d.set(0, 0, -end);
		} else if (u <= flat + arc) {
			const a = (u - flat) / radius;
			const nx = Math.sin(a);
			const nz = end * Math.cos(a);
			o.set(flat + nx * far, y, cz + nz * far);
			d.set(-nx, 0, -nz);
		} else {
			o.set(far, y, cz - end * (u - flat - arc));
			d.set(-1, 0, 0);
		}
	};
}

/** Rayons parallèles venant de l'avant (end = -1) ou de l'arrière (+1), u = x. */
export function facePath(end: -1 | 1): RayPath {
	return (u, y, o, d) => {
		o.set(u, y, end * 8);
		d.set(0, 0, -end);
	};
}

export interface DecalSpec {
	path: RayPath;
	u0: number;
	u1: number;
	nu: number;
	/** Bas et haut de la bande, t = 0..1 le long de u. */
	lo: (t: number) => number;
	hi: (t: number) => number;
	nv: number;
	/** Décollement de la surface, m. */
	lift?: number;
	/** Symétrique gauche (x → -x). */
	mirror?: boolean;
}

export interface Decal {
	geometry: THREE.BufferGeometry;
	/** Point à mi-hauteur de la bande, en t = 0..1 le long de u. */
	at(t: number): THREE.Vector3;
}

/**
 * Pose une bande sur `target` (maillages en repère voiture, matrices à jour). Les rayons qui
 * manquent la caisse reprennent le point précédent.
 */
export function makeDecal(target: THREE.Object3D, spec: DecalSpec): Decal {
	const ray = new THREE.Raycaster();
	const o = new THREE.Vector3();
	const d = new THREE.Vector3();
	const hits: THREE.Intersection[] = [];
	const lift = spec.lift ?? 0.005;
	const pos: number[] = [];
	const cols = spec.nv + 1;
	let last = new THREE.Vector3();
	for (let i = 0; i <= spec.nu; i++) {
		const t = i / spec.nu;
		const u = spec.u0 + (spec.u1 - spec.u0) * t;
		const lo = spec.lo(t);
		const hi = spec.hi(t);
		for (let j = 0; j <= spec.nv; j++) {
			const y = lo + ((hi - lo) * j) / spec.nv;
			spec.path(u, y, o, d);
			ray.set(o, d);
			hits.length = 0;
			ray.intersectObject(target, true, hits);
			if (hits.length) last = hits[0].point.clone().addScaledVector(d, -lift);
			pos.push(last.x, last.y, last.z);
		}
	}
	const index: number[] = [];
	for (let i = 0; i < spec.nu; i++) {
		for (let j = 0; j < spec.nv; j++) {
			const a = i * cols + j;
			index.push(a, a + 1, a + cols + 1, a, a + cols + 1, a + cols);
		}
	}
	// Orientation : la face doit regarder d'où viennent les rayons (vers l'extérieur).
	const mid = Math.floor(spec.nu / 2) * cols + Math.floor(spec.nv / 2);
	const pa = new THREE.Vector3().fromArray(pos, mid * 3);
	const pb = new THREE.Vector3().fromArray(pos, (mid + 1) * 3);
	const pc = new THREE.Vector3().fromArray(pos, (mid + cols + 1) * 3);
	const n = new THREE.Vector3().subVectors(pb, pa).cross(new THREE.Vector3().subVectors(pc, pa));
	spec.path(spec.u0 + (spec.u1 - spec.u0) * (Math.floor(spec.nu / 2) / spec.nu), pa.y, o, d);
	let flip = n.dot(d) > 0;
	if (spec.mirror) {
		for (let i = 0; i < pos.length; i += 3) pos[i] = -pos[i];
		flip = !flip;
	}
	if (flip) for (let i = 0; i < index.length; i += 3) [index[i + 1], index[i + 2]] = [index[i + 2], index[i + 1]];
	const geometry = new THREE.BufferGeometry();
	geometry.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
	geometry.setIndex(index);
	geometry.computeVertexNormals();
	const at = (t: number) => {
		const i = Math.round(Math.min(1, Math.max(0, t)) * spec.nu);
		const j = spec.nv / 2;
		const a = new THREE.Vector3().fromArray(pos, (i * cols + Math.floor(j)) * 3);
		return a.lerp(new THREE.Vector3().fromArray(pos, (i * cols + Math.ceil(j)) * 3), 0.5);
	};
	return { geometry, at };
}

export const smooth = (a: number, b: number, x: number) => {
	const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
	return t * t * (3 - 2 * t);
};
