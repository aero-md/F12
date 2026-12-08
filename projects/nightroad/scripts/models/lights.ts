// Optiques émissives de chaque modèle, sur la caisse simplifiée (repère voiture : avant = -Z,
// droite = +X, sol à y = 0). Deux façons de les poser :
// - quand l'auteur a modelé la glace (phares et feux de la Civic, phares de la Porsche), on reprend
//   la glace elle-même (lens.ts) : forme, courbure et symétrie exactes ;
// - sinon, une bande lancée sur une grille (makeDecal), cotes relevées sur des vues orthographiques
//   graduées de la caisse.
// Les ancres des projecteurs sont au centre de la glace en x, y ; en z, juste devant l'optique, à
// peine assez pour que le cône du spot de la nuit n'attrape pas la caisse (bouclier, aile).
import * as THREE from 'three';
import { cornerPath, facePath, makeDecal, smooth, type DecalSpec, type RayPath } from '../../src/car/decals';
import type { CarModelId } from '../../src/core/types';
import type { MaterialName } from './build';
import { Surface, centroid, clip, toGeometry, type LensSpec, type Tris } from './lens';

export interface LightSet {
	meshes: Partial<Record<MaterialName, THREE.BufferGeometry[]>>;
	anchors: Record<'headlightL' | 'headlightR' | 'taillightL' | 'taillightR', THREE.Vector3>;
}

/** `body` : caisse seule ; `full` : caisse et accessoires (aileron…). */
type Layout = (body: THREE.Mesh, full: THREE.Object3D) => LightSet;
type Meshes = LightSet['meshes'];

/** Décollement des glaces reprises sur la caisse, m. */
const LENS_LIFT = 0.004;
/** Demi-angle du cône des phares (night/tune.ts : beamAngle 0,68 rad), avec une marge. */
const BEAM_CLEAR = 0.74;

const put = (meshes: Meshes, name: MaterialName, g: THREE.BufferGeometry) => (meshes[name] ??= []).push(g);

/** Pose une paire symétrique dans `name` ; rend le décalque droit. */
function pair(body: THREE.Mesh, meshes: Meshes, name: MaterialName, spec: Omit<DecalSpec, 'mirror'>) {
	const r = makeDecal(body, { ...spec, mirror: false });
	put(meshes, name, r.geometry);
	put(meshes, name, makeDecal(body, { ...spec, mirror: true }).geometry);
	return r;
}

/** Glace modelée, des deux côtés (chaque côté pris sur sa propre surface) ; rend le côté droit. */
function lensPair(surface: Surface, spec: LensSpec): [Tris, Tris] {
	return [surface.tris(surface.lens(spec, 1), LENS_LIFT), surface.tris(surface.lens(spec, -1), LENS_LIFT)];
}

/**
 * Ancres des phares : (x, y) = centre de la face avant de la glace droite ; z avancé depuis la glace
 * jusqu'à ce qu'aucun sommet de la caisse ne tombe dans le cône du spot. Feux : centre du feu
 * droit, derrière la poupe.
 */
function lampAnchors(body: THREE.Mesh, head: THREE.Vector3, tail: THREE.Vector3): LightSet['anchors'] {
	const e = extent(body);
	const p = body.geometry.getAttribute('position');
	const tan = Math.tan(BEAM_CLEAR);
	const clear = (z: number) => {
		for (let i = 0; i < p.count; i++) {
			const along = z - p.getZ(i);
			if (along > 0.005 && Math.hypot(p.getX(i) - head.x, p.getY(i) - head.y) < along * tan) return false;
		}
		return true;
	};
	// Départ : 1 cm devant la glace, au droit de l'ancre.
	const hit = new THREE.Raycaster(new THREE.Vector3(head.x, head.y, -8), new THREE.Vector3(0, 0, 1)).intersectObject(body, false)[0];
	let hz = (hit ? hit.point.z : head.z) - 0.01;
	while (hz > e.front - 0.02 && !clear(hz)) hz -= 0.005;
	const tz = Math.max(tail.z, e.rear) + 0.02;
	return {
		headlightL: new THREE.Vector3(-head.x, head.y, hz),
		headlightR: new THREE.Vector3(head.x, head.y, hz),
		taillightL: new THREE.Vector3(-tail.x, tail.y, tz),
		taillightR: new THREE.Vector3(tail.x, tail.y, tz),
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

/** Bas du feu rouge des blocs arrière de la Civic : en dessous, la glace claire du recul. */
const CIVIC_REVERSE_TOP = 0.735;

const civic: Layout = (body, full) => {
	const m: Meshes = {};
	const s = new Surface(body);
	// Amandes : la glace modelée, de la calandre jusque sur l'aile (x 0,41…0,78, z -2,03…-1,71).
	const [headR, headL] = lensPair(s, { from: [0.55, 0.6, -8], dir: [0, 0, 1], crease: 25, min: [0.38, 0.48, -2.3], max: [0.86, 0.72, -1.65] });
	put(m, 'head', toGeometry(headR));
	put(m, 'head', toGeometry(headL));
	// Calandre fine et entrée d'air du bouclier.
	put(m, 'grille', makeDecal(body, band(facePath(-1), -0.25, 0.25, flat(0.54), flat(0.585), 6, 2, 0.004)).geometry);
	put(m, 'grille', makeDecal(body, band(facePath(-1), -0.4, 0.4, flat(0.315), (t) => 0.37 - 0.01 * Math.abs(2 * t - 1), 8, 2, 0.004)).geometry);
	// Feux : blocs verticaux dans les coins du hayon, qui tournent sur l'aile (x 0,59…0,80,
	// y 0,645…0,95, z 1,72…1,87) ; rouge en haut, glace claire du recul en bas.
	let tailR: Tris = [];
	for (const tris of lensPair(s, { from: [0.72, 0.8, 8], dir: [0, 0, -1], crease: 25, min: [0.45, 0.55, 1.4], max: [0.95, 1.0, 2.1] })) {
		const { pos: red, neg: clear } = clip(tris, [0, 1, 0], CIVIC_REVERSE_TOP);
		put(m, 'tail', toGeometry(red));
		put(m, 'reverse', toGeometry(clear));
		if (!tailR.length) tailR = red;
	}
	// Plaque dans son logement du hayon (x ±0,30, y 0,67…0,84).
	put(m, 'plate', makeDecal(body, band(facePath(1), -0.26, 0.26, flat(0.71), flat(0.82), 4, 2)).geometry);
	// 3e stop : bande au bord de fuite du becquet de toit (face arrière, y 1,331…1,343).
	put(m, 'brake3', makeDecal(full, band(facePath(1), -0.17, 0.17, flat(1.332), flat(1.342), 6, 1, 0.003)).geometry);
	return { meshes: m, anchors: lampAnchors(body, centroid(headR, [0, 0, -1]), centroid(tailR, [0, 0, 1])) };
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

/** Panneau arrière de la Porsche, entre les ailes élargies : seule face à peu près verticale. */
const P_PANEL = { lo: 0.662, hi: 0.755, edge: 0.432 } as const;

const porsche: Layout = (body) => {
	const m: Meshes = {};
	const s = new Surface(body);
	// Phares ronds : la glace bombée modelée dans le cerclage de l'aile (centre ≈ 0,61 ; 0,64).
	const [headR, headL] = lensPair(s, { from: [0.6, 0.64, -8], dir: [0, 0, 1], crease: 16, min: [0.45, 0.5, -2.0], max: [0.75, 0.8, -1.6] });
	put(m, 'head', toGeometry(headR));
	put(m, 'head', toGeometry(headL));
	// Arrière : bandeau rouge pleine largeur sur le panneau entre les ailes (au-delà, les ailes
	// élargies regardent vers le haut : la bande s'y étalait sur 40 cm), feux aux extrémités,
	// recul à leur bord intérieur.
	const strip = (u0: number, u1: number, nu: number) => band(facePath(1), u0, u1, flat(P_PANEL.lo), flat(P_PANEL.hi), nu, 4, 0.004);
	put(m, 'garnish', makeDecal(body, strip(-0.265, 0.265, 12)).geometry);
	pair(body, m, 'reverse', strip(0.265, 0.305, 2));
	const t = pair(body, m, 'tail', strip(0.305, P_PANEL.edge, 4));
	return { meshes: m, anchors: lampAnchors(body, centroid(headR, [0, 0, -1]), t.at(0.5)) };
};

export const LIGHT_LAYOUTS: Record<CarModelId, Layout> = { civic, bmw, porsche };
