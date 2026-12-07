// Optiques émissives de chaque modèle, posées par lancer de rayons sur la caisse simplifiée
// (repère voiture : avant = -Z, droite = +X, sol à y = 0). Positions relevées à l'œil sur une
// grille graduée devant chaque face. Les ancres des projecteurs sont avancées juste devant la caisse
// (sinon le spot de la nuit éclaire le bouclier qui dépasse devant l'optique).
import * as THREE from 'three';
import { cornerPath, facePath, makeDecal, smooth, type DecalSpec, type RayPath } from '../../src/car/decals';
import type { CarModelId } from '../../src/core/types';
import type { MaterialName } from './build';

export interface LightSet {
	meshes: Partial<Record<MaterialName, THREE.BufferGeometry[]>>;
	anchors: Record<'headlightL' | 'headlightR' | 'taillightL' | 'taillightR', THREE.Vector3>;
}

type Layout = (body: THREE.Mesh) => LightSet;
type Meshes = LightSet['meshes'];

const put = (meshes: Meshes, name: MaterialName, g: THREE.BufferGeometry) => (meshes[name] ??= []).push(g);

/** Pose une paire symétrique dans `name` ; rend le décalque droit. */
function pair(body: THREE.Mesh, meshes: Meshes, name: MaterialName, spec: Omit<DecalSpec, 'mirror'>) {
	const r = makeDecal(body, { ...spec, mirror: false });
	put(meshes, name, r.geometry);
	put(meshes, name, makeDecal(body, { ...spec, mirror: true }).geometry);
	return r;
}

/** Disque face à l'avant ou à l'arrière, centré en (cx, cy), rayon r. */
function disc(end: -1 | 1, cx: number, cy: number, r: number): Omit<DecalSpec, 'mirror'> {
	return {
		path: facePath(end),
		u0: cx - r,
		u1: cx + r,
		nu: 12,
		lo: (t) => cy - r * Math.sqrt(Math.max(0, 1 - (2 * t - 1) ** 2)),
		hi: (t) => cy + r * Math.sqrt(Math.max(0, 1 - (2 * t - 1) ** 2)),
		nv: 6,
		lift: 0.006,
	};
}

/** Extrémités de la caisse (pour avancer les ancres devant le bouclier). */
function extent(body: THREE.Mesh) {
	body.geometry.computeBoundingBox();
	const b = body.geometry.boundingBox as THREE.Box3;
	return { front: b.min.z, rear: b.max.z };
}

function anchors(body: THREE.Mesh, head: THREE.Vector3, tail: THREE.Vector3): LightSet['anchors'] {
	const e = extent(body);
	const hz = Math.min(head.z, e.front) - 0.02;
	const tz = Math.max(tail.z, e.rear) + 0.02;
	return {
		headlightL: new THREE.Vector3(-head.x, head.y, hz),
		headlightR: new THREE.Vector3(head.x, head.y, hz),
		taillightL: new THREE.Vector3(-tail.x, tail.y, tz),
		taillightR: new THREE.Vector3(tail.x, tail.y, tz),
	};
}

const band = (path: RayPath, u0: number, u1: number, lo: (t: number) => number, hi: (t: number) => number, nu = 10, nv = 4, lift = 0.006) =>
	({ path, u0, u1, nu, lo, hi, nv, lift }) satisfies Omit<DecalSpec, 'mirror'>;
const flat = (v: number) => () => v;

/* ── Honda Civic Type R (EK9) ─────────────────────────────────────────────── */

const civic: Layout = (body) => {
	const m: Meshes = {};
	// Amandes : haut presque droit, bas qui plonge vers l'extérieur.
	const front = cornerPath(-1, 0.62, -1.7, 0.35);
	const h = pair(body, m, 'head', band(front, 0.41, 0.74, (t) => 0.557 - 0.046 * t, (t) => 0.665 + 0.012 * smooth(0, 0.6, t) - 0.02 * smooth(0.85, 1, t), 12, 5));
	// Calandre fine et entrée d'air du bouclier.
	put(m, 'grille', makeDecal(body, band(facePath(-1), -0.25, 0.25, flat(0.54), flat(0.585), 6, 2, 0.004)).geometry);
	put(m, 'grille', makeDecal(body, band(facePath(-1), -0.4, 0.4, flat(0.315), (t) => 0.37 - 0.01 * Math.abs(2 * t - 1), 8, 2, 0.004)).geometry);
	// Arrière : blocs d'angle, recul côté hayon, plaque éclairée, 3e stop dans le becquet.
	const rear = cornerPath(1, 0.6, 1.6, 0.35);
	pair(body, m, 'reverse', band(rear, 0.33, 0.42, flat(0.8), flat(0.89), 3));
	const t = pair(body, m, 'tail', band(rear, 0.42, 0.8, flat(0.8), (k) => 0.892 - 0.01 * smooth(0.8, 1, k), 12));
	put(m, 'plate', makeDecal(body, band(facePath(1), -0.26, 0.26, flat(0.71), flat(0.82), 4, 2)).geometry);
	put(m, 'brake3', makeDecal(body, band(facePath(1), -0.18, 0.18, flat(1.19), flat(1.207), 4, 1, 0.004)).geometry);
	return { meshes: m, anchors: anchors(body, h.at(0.45), t.at(0.4)) };
};

/* ── BMW M3 (E36) ──────────────────────────────────────────────────────────── */

const bmw: Layout = (body) => {
	const m: Meshes = {};
	// Doubles phares sous une glace commune, haricots noirs entre les deux.
	const front = cornerPath(-1, 0.6, -1.75, 0.35);
	const h = pair(body, m, 'head', band(front, 0.33, 0.68, flat(0.585), (t) => 0.685 - 0.01 * smooth(0.7, 1, t), 12, 4));
	pair(body, m, 'grille', band(facePath(-1), 0.04, 0.22, (t) => 0.58 + 0.012 * Math.abs(2 * t - 1), (t) => 0.66 - 0.012 * Math.abs(2 * t - 1), 6, 3, 0.004));
	// Arrière : feux d'angle qui tournent sur le flanc, recul côté coffre, plaque.
	const rear = cornerPath(1, 0.62, 1.9, 0.3);
	pair(body, m, 'reverse', band(rear, 0.36, 0.45, flat(0.8), flat(0.9), 3));
	const t = pair(body, m, 'tail', band(rear, 0.45, 0.9, flat(0.8), (k) => 0.9 - 0.015 * smooth(0.75, 1, k), 14));
	put(m, 'plate', makeDecal(body, band(facePath(1), -0.26, 0.26, flat(0.7), flat(0.81), 4, 2)).geometry);
	return { meshes: m, anchors: anchors(body, h.at(0.5), t.at(0.3)) };
};

/* ── Porsche 911 RWB (964) ─────────────────────────────────────────────────── */

const porsche: Layout = (body) => {
	const m: Meshes = {};
	// Phares ronds sur les ailes.
	const h = pair(body, m, 'head', disc(-1, 0.585, 0.652, 0.095));
	// Arrière : bandeau rouge pleine largeur, feux aux extrémités, recul à leur bord intérieur.
	put(m, 'garnish', makeDecal(body, band(facePath(1), -0.3, 0.3, flat(0.585), flat(0.725), 8, 4)).geometry);
	pair(body, m, 'reverse', band(facePath(1), 0.3, 0.36, flat(0.585), flat(0.725), 2, 4));
	const t = pair(body, m, 'tail', band(facePath(1), 0.36, 0.62, flat(0.585), flat(0.725), 8, 4));
	return { meshes: m, anchors: anchors(body, h.at(0.5), t.at(0.5)) };
};

export const LIGHT_LAYOUTS: Record<CarModelId, Layout> = { civic, bmw, porsche };
