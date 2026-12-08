// Modèle low-poly de la Civic EK 3 portes, construit en code.
// - Caisse : un « loft » de sections transversales le long de Z. Chaque ligne de caractère (bas de
//   caisse, ceinture de caisse, haut de vitre, pavillon…) est une piste de points clés (z, x, y) ;
//   les extrémités sont arrondies en plan, les passages de roue découpés à la volée.
// - Optiques, calandre, plaque : des « décalcomanies » posées sur la caisse par lancer de rayons,
//   pour épouser la forme sans la contraindre.
// Repère : avant = -Z, droite = +X, origine au sol au milieu de l'empattement.
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import type { CarAnchors } from '../core/types';
import { LIGHTS, PAINT_COLOR } from './config';
import { cornerPath, makeDecal, smooth, type DecalSpec, type RayPath } from './decals';
import { CIVIC } from './profiles';
import { WHEEL_X, WHEEL_Z } from './dynamics';
import type { Skin } from './skins';

/* ── Profil de caisse ──────────────────────────────────────────────────────── */

type Key = readonly [z: number, x: number, y: number];

// Pistes d'une demi-section, du bas au centre jusqu'au haut au centre (x = demi-largeur nominale,
// avant l'arrondi des extrémités).
const TRACKS: readonly (readonly Key[])[] = [
	// 0 bas, axe
	[[-2.16, 0, 0.27], [-2.06, 0, 0.21], [-1.86, 0, 0.17], [-1.5, 0, 0.155], [1.6, 0, 0.16], [1.86, 0, 0.2], [2.01, 0, 0.3]],
	// 1 bord intérieur des passages de roue
	[[-2.16, 0.57, 0.275], [-2.06, 0.57, 0.215], [-1.86, 0.57, 0.175], [-1.5, 0.57, 0.16], [1.6, 0.57, 0.165], [1.86, 0.57, 0.205], [2.01, 0.57, 0.305]],
	// 2 bas de caisse, arête inférieure
	[[-2.16, 0.8, 0.29], [-2.06, 0.8, 0.235], [-1.86, 0.8, 0.2], [-1.5, 0.81, 0.185], [1.6, 0.81, 0.19], [1.86, 0.8, 0.225], [2.01, 0.8, 0.315]],
	// 3 lèvre basse (bouclier, bas de porte)
	[[-2.16, 0.835, 0.34], [-2.0, 0.84, 0.32], [-1.6, 0.845, 0.3], [1.6, 0.845, 0.31], [2.01, 0.84, 0.35]],
	// 4 flanc, plus grande largeur ; haut des boucliers aux extrémités
	[[-2.16, 0.845, 0.525], [-2.0, 0.85, 0.545], [-1.6, 0.85, 0.565], [1.6, 0.85, 0.585], [1.9, 0.85, 0.595], [2.01, 0.845, 0.57]],
	// 5 épaule : bord du capot, haut des ailes, sous la vitre, puis le tour du hayon
	[
		[-2.16, 0.82, 0.585], [-2.08, 0.83, 0.642], [-2.0, 0.835, 0.675], [-1.85, 0.835, 0.718], [-1.31, 0.835, 0.79],
		[-0.86, 0.835, 0.842], [-0.3, 0.838, 0.855], [0.6, 0.84, 0.865], [1.3, 0.84, 0.875], [1.62, 0.838, 0.872],
		[1.72, 0.835, 0.865], [1.8, 0.83, 0.83], [1.88, 0.83, 0.72], [1.93, 0.83, 0.632], [2.01, 0.82, 0.575],
	],
	// 6 ceinture de caisse (bas des vitres) ; capot ; hayon
	[
		[-2.16, 0.78, 0.605], [-2.08, 0.79, 0.66], [-2.0, 0.795, 0.692], [-1.85, 0.8, 0.735], [-1.31, 0.8, 0.815],
		[-0.86, 0.8, 0.885], [-0.8, 0.795, 0.935], [0.0, 0.797, 0.945], [1.0, 0.8, 0.962], [1.2, 0.795, 0.972],
		[1.32, 0.787, 0.975], [1.55, 0.772, 0.965], [1.7, 0.755, 0.95], [1.76, 0.745, 0.918], [1.84, 0.74, 0.815],
		[1.9, 0.74, 0.7], [1.93, 0.74, 0.627], [2.01, 0.72, 0.572],
	],
	// 7 haut des vitres latérales, montant de pare-brise, montant arrière
	[
		[-2.16, 0.75, 0.615], [-2.08, 0.76, 0.668], [-2.0, 0.765, 0.7], [-1.85, 0.77, 0.743], [-1.31, 0.77, 0.824],
		[-0.86, 0.77, 0.895], [-0.8, 0.785, 0.945], [-0.45, 0.735, 1.15], [-0.07, 0.67, 1.295], [0.5, 0.665, 1.305],
		[1.0, 0.665, 1.3], [1.24, 0.665, 1.286], [1.32, 0.65, 1.262], [1.55, 0.63, 1.08], [1.7, 0.615, 0.965],
		[1.76, 0.61, 0.923], [1.84, 0.61, 0.818], [1.9, 0.61, 0.702], [1.93, 0.61, 0.628], [2.01, 0.6, 0.573],
	],
	// 8 arête de pavillon, bord du pare-brise et de la lunette
	[
		[-2.16, 0.7, 0.62], [-2.08, 0.71, 0.673], [-2.0, 0.715, 0.705], [-1.85, 0.72, 0.749], [-1.31, 0.725, 0.832],
		[-0.86, 0.73, 0.905], [-0.84, 0.725, 0.935], [-0.45, 0.69, 1.158], [-0.07, 0.63, 1.322], [0.5, 0.625, 1.336],
		[1.0, 0.625, 1.331], [1.24, 0.6, 1.316], [1.3, 0.5, 1.3], [1.52, 0.525, 1.125], [1.7, 0.545, 0.982],
		[1.76, 0.55, 0.932], [1.84, 0.55, 0.822], [1.9, 0.55, 0.705], [1.93, 0.55, 0.629], [2.01, 0.54, 0.574],
	],
	// 9 bombé du pavillon et du capot
	[
		[-2.16, 0.42, 0.626], [-2.08, 0.42, 0.678], [-2.0, 0.42, 0.711], [-1.85, 0.42, 0.756], [-1.31, 0.42, 0.844],
		[-0.86, 0.42, 0.922], [-0.84, 0.4, 0.941], [-0.45, 0.4, 1.172], [-0.07, 0.4, 1.344], [0.5, 0.4, 1.362],
		[1.0, 0.4, 1.355], [1.24, 0.4, 1.336], [1.3, 0.4, 1.316], [1.52, 0.4, 1.138], [1.72, 0.4, 0.97],
		[1.76, 0.4, 0.932], [1.84, 0.4, 0.826], [1.9, 0.4, 0.708], [1.93, 0.4, 0.63], [1.985, 0.4, 0.605], [2.01, 0.4, 0.575],
	],
	// 10 haut, axe
	[
		[-2.16, 0, 0.63], [-2.12, 0, 0.66], [-2.08, 0, 0.68], [-2.0, 0, 0.715], [-1.85, 0, 0.76], [-1.31, 0, 0.85],
		[-0.86, 0, 0.928], [-0.84, 0, 0.945], [-0.45, 0, 1.178], [-0.07, 0, 1.35], [0.5, 0, 1.37], [1.0, 0, 1.362],
		[1.24, 0, 1.342], [1.3, 0, 1.32], [1.52, 0, 1.142], [1.72, 0, 0.975], [1.76, 0, 0.936], [1.84, 0, 0.83],
		[1.9, 0, 0.71], [1.93, 0, 0.632], [1.985, 0, 0.607], [2.01, 0, 0.576],
	],
];
const NT = TRACKS.length;
const Z_FRONT = -2.16;
const Z_REAR = 2.01;
/** Arrondi des extrémités en plan : début de l'arrondi, largeur relative restante au bout. */
const ROUND_FRONT = { start: -1.9, scale: 0.52 };
const ROUND_REAR = { start: 1.76, scale: 0.62 };
/** Passages de roue : centre du cercle (hauteur), rayon. */
const ARCH_Y = 0.255;
const ARCH_R = 0.41;

/** Fenêtres et pare-brise, en z (milieu de tranche). */
const SIDE_GLASS: readonly [number, number] = [-0.8, 1.02];
const WINDSHIELD: readonly [number, number] = [-0.84, -0.07];
const COWL: readonly [number, number] = [-0.862, -0.84];
const HATCH_GLASS: readonly [number, number] = [1.3, 1.71];

const Mat = { Paint: 0, Glass: 1, Trim: 2, Under: 3 } as const;
type Mat = (typeof Mat)[keyof typeof Mat];

function sampleTrack(keys: readonly Key[], z: number, out: { x: number; y: number }) {
	if (z <= keys[0][0]) {
		out.x = keys[0][1];
		out.y = keys[0][2];
		return;
	}
	for (let i = 1; i < keys.length; i++) {
		if (z <= keys[i][0]) {
			const a = keys[i - 1];
			const b = keys[i];
			const t = (z - a[0]) / (b[0] - a[0]);
			out.x = a[1] + (b[1] - a[1]) * t;
			out.y = a[2] + (b[2] - a[2]) * t;
			return;
		}
	}
	const last = keys[keys.length - 1];
	out.x = last[1];
	out.y = last[2];
}

function endScale(z: number): number {
	if (z < ROUND_FRONT.start) {
		const t = Math.min(1, (z - ROUND_FRONT.start) / (Z_FRONT - ROUND_FRONT.start));
		return ROUND_FRONT.scale + (1 - ROUND_FRONT.scale) * Math.sqrt(1 - t * t);
	}
	if (z > ROUND_REAR.start) {
		const t = Math.min(1, (z - ROUND_REAR.start) / (Z_REAR - ROUND_REAR.start));
		return ROUND_REAR.scale + (1 - ROUND_REAR.scale) * Math.sqrt(1 - t * t);
	}
	return 1;
}

/** Hauteur du haut du passage de roue en z, ou -Infinity hors passage. */
function archTop(z: number): number {
	for (const wz of [WHEEL_Z[0], WHEEL_Z[2]]) {
		const d = z - wz;
		if (d > -ARCH_R && d < ARCH_R) return ARCH_Y + Math.sqrt(ARCH_R * ARCH_R - d * d);
	}
	return -Infinity;
}

function sectionZs(): number[] {
	const zs = new Set<number>();
	for (const keys of TRACKS) for (const k of keys) zs.add(k[0]);
	const n = 8;
	for (let i = 0; i <= n; i++) {
		const t = Math.sin((i / n) * (Math.PI / 2));
		zs.add(ROUND_FRONT.start + t * (Z_FRONT - ROUND_FRONT.start));
		zs.add(ROUND_REAR.start + t * (Z_REAR - ROUND_REAR.start));
	}
	for (const wz of [WHEEL_Z[0], WHEEL_Z[2]]) {
		const m = 14;
		for (let i = 0; i <= m; i++) zs.add(wz - ARCH_R + (2 * ARCH_R * i) / m);
	}
	for (let z = -1.8; z < 1.7; z += 0.12) zs.add(z);
	for (const r of [SIDE_GLASS, WINDSHIELD, COWL, HATCH_GLASS]) {
		zs.add(r[0]);
		zs.add(r[1]);
	}
	return [...zs].filter((z) => z >= Z_FRONT && z <= Z_REAR).sort((a, b) => a - b);
}

function stripMaterial(j: number, z: number): Mat {
	if (j <= 1) return Mat.Under;
	const inside = (r: readonly [number, number]) => z > r[0] && z < r[1];
	if (j === 6 && inside(SIDE_GLASS)) return Mat.Glass;
	if (j >= 8) {
		if (inside(COWL)) return Mat.Trim;
		if (inside(WINDSHIELD) || inside(HATCH_GLASS)) return Mat.Glass;
	}
	return Mat.Paint;
}

/** Caisse : géométrie indexée, un groupe par matériau (peinture, vitres, noir, dessous). */
function buildBody(): THREE.BufferGeometry {
	const zs = sectionZs();
	const ring = 2 * NT - 2; // les deux points d'axe ne sont pas dédoublés
	const pos: number[] = [];
	const p = { x: 0, y: 0 };
	for (const z of zs) {
		const s = endScale(z);
		const arch = archTop(z);
		const xs: number[] = [];
		const ys: number[] = [];
		for (let t = 0; t < NT; t++) {
			sampleTrack(TRACKS[t], z, p);
			xs.push(p.x * s);
			ys.push(p.y);
		}
		if (arch > ys[2]) {
			ys[1] = Math.max(ys[1], arch);
			ys[2] = arch;
			xs[2] = xs[3];
			ys[3] = Math.max(ys[3], arch + 0.012);
			ys[4] = Math.max(ys[4], arch + 0.025);
		}
		// Anneau : axe bas → côté droit → axe haut → côté gauche.
		for (let t = 0; t < NT; t++) pos.push(xs[t], ys[t], z);
		for (let t = NT - 2; t >= 1; t--) pos.push(-xs[t], ys[t], z);
	}

	const groups: number[][] = [[], [], [], []];
	for (let k = 0; k < zs.length - 1; k++) {
		const zMid = (zs[k] + zs[k + 1]) / 2;
		for (let j = 0; j < ring; j++) {
			const j2 = (j + 1) % ring;
			const a = k * ring + j;
			const b = k * ring + j2;
			const c = (k + 1) * ring + j2;
			const d = (k + 1) * ring + j;
			// Piste correspondante (symétrie gauche/droite).
			const track = j < NT - 1 ? j : ring - j - 1;
			groups[stripMaterial(track, zMid)].push(a, b, c, a, c, d);
		}
	}
	// Bouchons avant et arrière : éventail depuis le centre de la section.
	const capFan = (k: number, front: boolean) => {
		let cx = 0;
		let cy = 0;
		for (let j = 0; j < ring; j++) {
			cx += pos[(k * ring + j) * 3];
			cy += pos[(k * ring + j) * 3 + 1];
		}
		const center = pos.length / 3;
		pos.push(cx / ring, cy / ring, zs[k]);
		for (let j = 0; j < ring; j++) {
			const a = k * ring + j;
			const b = k * ring + ((j + 1) % ring);
			if (front) groups[Mat.Paint].push(center, b, a);
			else groups[Mat.Paint].push(center, a, b);
		}
	};
	capFan(0, true);
	capFan(zs.length - 1, false);

	const geo = new THREE.BufferGeometry();
	geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
	const index: number[] = [];
	for (let m = 0; m < groups.length; m++) {
		geo.addGroup(index.length, groups[m].length, m);
		for (const i of groups[m]) index.push(i);
	}
	geo.setIndex(index);
	geo.computeVertexNormals();
	geo.computeBoundingSphere();
	return geo;
}

/* ── Roues ─────────────────────────────────────────────────────────────────── */

function buildWheelGeometries() {
	const R = CIVIC.power.wheelRadius;
	const RIM = 0.19;
	const W = 0.098;
	// Pneu : profil tourné autour de l'axe, puis couché sur X (flanc extérieur vers +X).
	const profile = [
		[RIM, -W + 0.002],
		[0.245, -W],
		[R - 0.016, -W + 0.006],
		[R, -W + 0.024],
		[R, W - 0.024],
		[R - 0.016, W - 0.006],
		[0.245, W],
		[RIM, W - 0.002],
	].map(([r, y]) => new THREE.Vector2(r, y));
	const tyre = new THREE.LatheGeometry(profile, 22).rotateZ(-Math.PI / 2);

	const disc = (r: number, x: number) => new THREE.CircleGeometry(r, 22).rotateY(Math.PI / 2).translate(x, 0, 0);
	const barrel = new THREE.CylinderGeometry(RIM, RIM, 0.17, 22, 1, true).rotateZ(Math.PI / 2);
	const dark = mergeGeometries([barrel, disc(RIM, -0.03)].map((g) => g.toNonIndexed()));
	barrel.dispose();

	const parts: THREE.BufferGeometry[] = [];
	const lip = new THREE.RingGeometry(RIM - 0.022, RIM + 0.004, 22, 1).rotateY(Math.PI / 2).translate(0.074, 0, 0);
	parts.push(lip);
	const hub = new THREE.CylinderGeometry(0.058, 0.064, 0.05, 10).rotateZ(Math.PI / 2).translate(0.058, 0, 0);
	parts.push(hub);
	for (let i = 0; i < 5; i++) {
		const spoke = new THREE.BoxGeometry(0.026, 0.13, 0.042).translate(0.058, 0.115, 0).rotateX((i / 5) * Math.PI * 2);
		parts.push(spoke);
	}
	const rim = mergeGeometries(parts.map((g) => g.toNonIndexed()));
	for (const g of parts) g.dispose();
	return { tyre, rim, dark };
}

/* ── Ombre de contact ──────────────────────────────────────────────────────── */

function blobTexture(): THREE.DataTexture {
	const n = 64;
	const data = new Uint8Array(n * n * 4);
	for (let y = 0; y < n; y++) {
		for (let x = 0; x < n; x++) {
			const dx = (x + 0.5) / n - 0.5;
			const dy = (y + 0.5) / n - 0.5;
			const r = Math.hypot(dx * 2, dy * 2);
			const a = 1 - smooth(0.45, 1, r);
			data[(y * n + x) * 4 + 3] = Math.round(255 * a);
		}
	}
	const tex = new THREE.DataTexture(data, n, n, THREE.RGBAFormat);
	tex.magFilter = THREE.LinearFilter;
	tex.minFilter = THREE.LinearFilter;
	tex.needsUpdate = true;
	return tex;
}

/* ── Assemblage ────────────────────────────────────────────────────────────── */

export interface Wheel {
	/** Moyeu : position (suspension) et braquage (rotation.y). */
	pivot: THREE.Object3D;
	/** Rotation de la roue (rotation.x). */
	spinner: THREE.Object3D;
	/** Hauteur du moyeu au repos (rayon de la roue affichée), m. */
	restY: number;
}

export interface CivicModel {
	root: THREE.Group;
	anchors: CarAnchors;
	/** AVG, AVD, ARG, ARD. */
	wheels: Wheel[];
	shadow: THREE.Mesh;
	materials: {
		paint: THREE.MeshStandardMaterial;
		head: THREE.MeshStandardMaterial;
		tail: THREE.MeshStandardMaterial;
		brake3: THREE.MeshStandardMaterial;
		reverse: THREE.MeshStandardMaterial;
		shadow: THREE.MeshBasicMaterial;
	};
	/**
	 * Remplace le visuel par un habillage GLB (null : retour à la low-poly). L'habillage précédent est
	 * libéré. `paint` = teinte de caisse.
	 */
	applySkin(skin: Skin | null, paint: number): void;
	/** Matériaux partagés, par nom de matériau des GLB. */
	readonly skinMaterials: Readonly<Record<string, THREE.Material>>;
	dispose(): void;
}

export function buildCivic(): CivicModel {
	const root = new THREE.Group();
	root.name = 'civic';
	root.rotation.order = 'YXZ';

	const std = (p: THREE.MeshStandardMaterialParameters) => new THREE.MeshStandardMaterial({ flatShading: true, ...p });
	const paint = std({ color: PAINT_COLOR, roughness: 0.42, metalness: 0.15 });
	const glass = std({ color: 0x0b1017, roughness: 0.22, metalness: 0.4 });
	const trim = std({ color: 0x141518, roughness: 0.75 });
	const under = std({ color: 0x0a0a0b, roughness: 1 });
	const tyreMat = std({ color: 0x18181a, roughness: 0.95 });
	const rimMat = std({ color: 0xc4c8ce, roughness: 0.35, metalness: 0.7 });
	const rimDark = std({ color: 0x2a2c30, roughness: 0.7, metalness: 0.3 });
	const decal = { polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 };
	const head = std({ color: 0xdfe4ea, emissive: 0xffe2b8, emissiveIntensity: LIGHTS.headLow, roughness: 0.25, ...decal });
	const tail = std({ color: 0x55070b, emissive: 0xff1a10, emissiveIntensity: LIGHTS.tailRunning, roughness: 0.3, ...decal });
	const brake3 = std({ color: 0x3a0507, emissive: 0xff1a10, emissiveIntensity: 0, roughness: 0.3, ...decal });
	const reverse = std({ color: 0xb8b8b8, emissive: 0xffffff, emissiveIntensity: 0, roughness: 0.25, ...decal });
	const garnish = std({ color: 0x2c0306, emissive: 0xff1a10, emissiveIntensity: 0.12, roughness: 0.25, ...decal });
	const plate = std({ color: 0xd9d8cf, emissive: 0xfff3dc, emissiveIntensity: LIGHTS.plate, roughness: 0.6, ...decal });
	const blackDecal = std({ color: 0x0d0e10, roughness: 0.8, ...decal });
	const materials: THREE.Material[] = [paint, glass, trim, under, tyreMat, rimMat, rimDark, head, tail, brake3, reverse, garnish, plate, blackDecal];
	const geometries: THREE.BufferGeometry[] = [];
	// Visuel codé (low-poly) : repli pendant le chargement d'un modèle GLB et en cas d'échec.
	const lowpoly = new THREE.Group();
	lowpoly.name = 'lowpoly';
	root.add(lowpoly);
	const add = (geo: THREE.BufferGeometry, mat: THREE.Material | THREE.Material[], parent: THREE.Object3D = lowpoly, shadow = true) => {
		geometries.push(geo);
		const mesh = new THREE.Mesh(geo, mat);
		mesh.castShadow = shadow;
		parent.add(mesh);
		return mesh;
	};

	/* Caisse */
	const bodyGeo = buildBody();
	const body = add(bodyGeo, [paint, glass, trim, under]);
	body.name = 'body';
	body.updateMatrixWorld(true);

	/* Optiques avant : amandes étirées qui enveloppent les coins */
	const headPath = cornerPath(-1, 0.3, -1.86, 0.5);
	const headTop = (t: number) => 0.603 + 0.052 * smooth(0, 0.8, t) - 0.012 * smooth(0.8, 1, t);
	const headSpec = (mirror: boolean): DecalSpec => ({
		path: headPath,
		u0: 0.335,
		u1: 1.08,
		nu: 14,
		nv: 3,
		hi: headTop,
		lo: (t) => {
			const h = t < 0.45 ? 0.046 + 0.066 * Math.sin(((t / 0.45) * Math.PI) / 2) : 0.112 * Math.pow(Math.cos((((t - 0.45) / 0.55) * Math.PI) / 2), 0.75);
			return headTop(t) - Math.max(h, 0.004);
		},
		lift: 0.006,
		mirror,
	});
	const headR = makeDecal(body, headSpec(false));
	const headL = makeDecal(body, headSpec(true));
	add(headR.geometry, head, lowpoly, false);
	add(headL.geometry, head, lowpoly, false);

	/* Calandre fine et entrée d'air du bouclier */
	const front = cornerPath(-1, 2, -1.86, 0.5);
	add(makeDecal(body, { path: front, u0: -0.3, u1: 0.3, nu: 6, lo: () => 0.562, hi: () => 0.6, nv: 1, lift: 0.004 }).geometry, blackDecal, lowpoly, false);
	add(
		makeDecal(body, { path: front, u0: -0.39, u1: 0.39, nu: 8, lo: () => 0.305, hi: (t) => 0.392 - 0.012 * Math.abs(t * 2 - 1), nv: 1, lift: 0.004 }).geometry,
		blackDecal,
		lowpoly,
		false,
	);

	/* Feux arrière : bandeau horizontal qui court sur le hayon et tourne sur les flancs */
	const rearPath = cornerPath(1, 0.42, 1.55, 0.45);
	const BAND_LO = 0.806;
	const BAND_HI = 0.924;
	add(makeDecal(body, { path: rearPath, u0: -0.4, u1: 0.4, nu: 8, lo: () => BAND_LO, hi: () => BAND_HI, nv: 1 }).geometry, garnish, lowpoly, false);
	const revSpec = (mirror: boolean): DecalSpec => ({ path: rearPath, u0: 0.4, u1: 0.52, nu: 2, lo: () => BAND_LO, hi: () => BAND_HI, nv: 1, mirror });
	add(makeDecal(body, revSpec(false)).geometry, reverse, lowpoly, false);
	add(makeDecal(body, revSpec(true)).geometry, reverse, lowpoly, false);
	const tailSpec = (mirror: boolean): DecalSpec => ({
		path: rearPath,
		u0: 0.52,
		u1: 0.42 + (0.45 * Math.PI) / 2 + 0.16,
		nu: 12,
		nv: 2,
		lo: (t) => BAND_LO + 0.035 * smooth(0.75, 1, t),
		hi: (t) => BAND_HI - 0.01 * smooth(0.75, 1, t),
		mirror,
	});
	const tailR = makeDecal(body, tailSpec(false));
	const tailL = makeDecal(body, tailSpec(true));
	add(tailR.geometry, tail, lowpoly, false);
	add(tailL.geometry, tail, lowpoly, false);

	/* Plaque arrière (éclairée) */
	add(makeDecal(body, { path: rearPath, u0: -0.26, u1: 0.26, nu: 4, lo: () => 0.4, hi: () => 0.505, nv: 1, lift: 0.006 }).geometry, plate, lowpoly, false);

	/* Becquet de pavillon et 3e feu stop */
	const wing = new THREE.Shape();
	const prof: [number, number][] = [
		[1.08, 1.346],
		[1.34, 1.36],
		[1.49, 1.342],
		[1.495, 1.296],
		[1.4, 1.29],
		[1.2, 1.322],
	];
	wing.moveTo(prof[0][0], prof[0][1]);
	for (let i = 1; i < prof.length; i++) wing.lineTo(prof[i][0], prof[i][1]);
	wing.closePath();
	const wingGeo = new THREE.ExtrudeGeometry(wing, { depth: 1.24, bevelEnabled: false }).rotateY(-Math.PI / 2).translate(0.62, 0, 0);
	add(wingGeo, paint);
	const b3 = add(new THREE.BoxGeometry(0.38, 0.018, 0.01), brake3, lowpoly, false);
	b3.position.set(0, 1.322, 1.497);

	/* Jonc latéral entre les passages de roue */
	const sidePath: RayPath = (u, y, o, d) => {
		o.set(5, y, u);
		d.set(-1, 0, 0);
	};
	const molding = (mirror: boolean): DecalSpec => ({ path: sidePath, u0: -0.86, u1: 0.86, nu: 6, lo: () => 0.485, hi: () => 0.525, nv: 1, lift: 0.006, mirror });
	add(makeDecal(body, molding(false)).geometry, blackDecal, lowpoly, false);
	add(makeDecal(body, molding(true)).geometry, blackDecal, lowpoly, false);

	/* Rétroviseurs : coque couleur caisse sur un pied noir */
	for (const side of [-1, 1]) {
		const shell = add(new THREE.BoxGeometry(0.07, 0.09, 0.13), paint);
		shell.position.set(side * 0.895, 1.035, -0.68);
		shell.rotation.y = side * 0.1;
		const arm = add(new THREE.BoxGeometry(0.12, 0.05, 0.09), trim);
		arm.position.set(side * 0.83, 1.0, -0.7);
	}

	/* Essuie-glace arrière */
	const wiper = add(new THREE.BoxGeometry(0.32, 0.012, 0.012), trim, lowpoly, false);
	wiper.position.set(0.1, 1.04, 1.665);
	wiper.rotation.set(-0.7, 0, 0.18);

	/* Roues */
	const wg = buildWheelGeometries();
	geometries.push(wg.tyre, wg.rim, wg.dark);
	const wheels: Wheel[] = [];
	const wheelSides: THREE.Object3D[] = [];
	for (let i = 0; i < 4; i++) {
		const pivot = new THREE.Object3D();
		pivot.position.set(WHEEL_X[i], CIVIC.power.wheelRadius, WHEEL_Z[i]);
		const spinner = new THREE.Object3D();
		const side = new THREE.Object3D();
		side.scale.x = WHEEL_X[i] < 0 ? -1 : 1;
		for (const [g, m] of [
			[wg.tyre, tyreMat],
			[wg.rim, rimMat],
			[wg.dark, rimDark],
		] as const) {
			const mesh = new THREE.Mesh(g, m);
			mesh.castShadow = true;
			side.add(mesh);
		}
		spinner.add(side);
		pivot.add(spinner);
		root.add(pivot);
		wheels.push({ pivot, spinner, restY: CIVIC.power.wheelRadius });
		wheelSides.push(side);
	}

	/* Ombre de contact (posée au sol par car.ts) */
	const shadowTex = blobTexture();
	const shadowMat = new THREE.MeshBasicMaterial({
		color: 0x000000,
		map: shadowTex,
		transparent: true,
		opacity: 0.6,
		depthWrite: false,
		polygonOffset: true,
		polygonOffsetFactor: -4,
		polygonOffsetUnits: -4,
	});
	materials.push(shadowMat);
	const shadow = add(new THREE.PlaneGeometry(2.25, 4.7).rotateX(-Math.PI / 2), shadowMat, root, false);
	shadow.position.set(0, 0.02, -0.07);
	shadow.renderOrder = -1;

	/* Ancres */
	const anchor = (name: string, x: number, y: number, z: number) => {
		const o = new THREE.Object3D();
		o.name = name;
		o.position.set(x, y, z);
		root.add(o);
		return o;
	};
	// Phares : au plus haut de l'amande, un peu devant la glace. Feux : sur la face arrière du bloc.
	const hl = headR.at(0.45);
	const tl = tailR.at(0.18);
	const anchors: CarAnchors = {
		headlightL: anchor('headlightL', -hl.x, hl.y, hl.z - 0.012),
		headlightR: anchor('headlightR', hl.x, hl.y, hl.z - 0.012),
		taillightL: anchor('taillightL', -tl.x, tl.y, tl.z + 0.012),
		taillightR: anchor('taillightR', tl.x, tl.y, tl.z + 0.012),
		cameraTarget: anchor('cameraTarget', 0, 0.95, 0.15),
		bumperCam: anchor('bumperCam', 0, 0.56, Z_FRONT - 0.06),
	};

	/* Habillages GLB */
	const lowAnchors = Object.fromEntries(Object.entries(anchors).map(([k, o]) => [k, o.position.clone()])) as Record<keyof CarAnchors, THREE.Vector3>;
	const skinMaterials: Record<string, THREE.Material> = { paint, glass, trim, tyre: tyreMat, rim: rimMat, head, tail, reverse, brake3, plate, garnish, grille: blackDecal };
	let skin: Skin | null = null;
	const applySkin = (next: Skin | null, color: number) => {
		if (skin) {
			skin.body.removeFromParent();
			for (const w of skin.wheels) w.removeFromParent();
			skin.dispose();
		}
		skin = next;
		paint.color.setHex(color);
		lowpoly.visible = !next;
		for (let i = 0; i < 4; i++) {
			const w = wheels[i];
			wheelSides[i].visible = !next;
			if (next) {
				const h = next.hubs[i];
				w.spinner.add(next.wheels[i]);
				w.pivot.position.set(h.x, h.y, h.z);
				w.restY = h.y;
			} else {
				w.pivot.position.set(WHEEL_X[i], CIVIC.power.wheelRadius, WHEEL_Z[i]);
				w.restY = CIVIC.power.wheelRadius;
			}
		}
		for (const k of Object.keys(anchors) as (keyof CarAnchors)[]) anchors[k].position.copy(next?.anchors[k] ?? lowAnchors[k]);
		if (next) {
			root.add(next.body);
			const b = next.box;
			shadow.scale.set((b.max.x - b.min.x) / 1.95, 1, (b.max.z - b.min.z) / 4.25);
			shadow.position.z = (b.min.z + b.max.z) / 2;
		} else {
			shadow.scale.set(1, 1, 1);
			shadow.position.z = -0.07;
		}
	};

	return {
		root,
		anchors,
		wheels,
		shadow,
		materials: { paint, head, tail, brake3, reverse, shadow: shadowMat },
		skinMaterials,
		applySkin,
		dispose() {
			applySkin(null, PAINT_COLOR);
			for (const g of geometries) g.dispose();
			for (const m of materials) m.dispose();
			shadowTex.dispose();
		},
	};
}
