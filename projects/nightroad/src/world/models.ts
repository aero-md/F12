// Géométries low-poly du décor, construites une fois. Repère local des objets de bord de route :
// X = droite de la route, Y = haut, +Z = face tournée vers la voiture qui arrive (-tangente).
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

function paint(geo: THREE.BufferGeometry, hex: number): THREE.BufferGeometry {
	const g = geo.index ? geo.toNonIndexed() : geo;
	if (g !== geo) geo.dispose();
	g.deleteAttribute('uv');
	const c = new THREE.Color(hex);
	const n = g.getAttribute('position').count;
	const col = new Float32Array(n * 3);
	for (let i = 0; i < n; i++) {
		col[i * 3] = c.r;
		col[i * 3 + 1] = c.g;
		col[i * 3 + 2] = c.b;
	}
	g.setAttribute('color', new THREE.BufferAttribute(col, 3));
	return g;
}

function merged(parts: THREE.BufferGeometry[]): THREE.BufferGeometry {
	const g = mergeGeometries(parts, false) as THREE.BufferGeometry;
	for (const p of parts) p.dispose();
	g.computeBoundingSphere();
	return g;
}

/** Conifère de 10 m (échelle 1), trois étages de cônes et un tronc. */
function tree(): THREE.BufferGeometry {
	const trunk = paint(new THREE.CylinderGeometry(0.18, 0.28, 2, 5).translate(0, 0.6, 0), 0x3b2d22);
	const c1 = paint(new THREE.ConeGeometry(2.3, 4.2, 6).translate(0, 3.2, 0), 0x24382a);
	const c2 = paint(new THREE.ConeGeometry(1.75, 3.6, 6).rotateY(0.5).translate(0, 5.4, 0), 0x2a4230);
	const c3 = paint(new THREE.ConeGeometry(1.15, 3.4, 6).rotateY(0.2).translate(0, 8.3, 0), 0x2f4a34);
	return merged([trunk, c1, c2, c3]);
}

/** Rocher : icosaèdre cabossé, base aplatie, ~1 m. */
function rock(): THREE.BufferGeometry {
	const g = new THREE.IcosahedronGeometry(1, 0);
	const p = g.getAttribute('position') as THREE.BufferAttribute;
	for (let i = 0; i < p.count; i++) {
		const x = p.getX(i);
		const y = p.getY(i);
		const z = p.getZ(i);
		const k = 0.8 + 0.35 * Math.abs(Math.sin(x * 12.9 + y * 78.2 + z * 37.7));
		p.setXYZ(i, x * k * 1.2, Math.max(-0.35, y * k * 0.75), z * k);
	}
	g.deleteAttribute('uv');
	g.computeVertexNormals();
	return g;
}

/** Balise de bord de route : poteau blanc, bande noire. Base 0,3 m sous le sol. */
function post(): THREE.BufferGeometry {
	const w = 0.1;
	const d = 0.12;
	const low = paint(new THREE.BoxGeometry(w, 1.05, d).translate(0, 0.225, 0), 0xa9a9a3);
	const band = paint(new THREE.BoxGeometry(w, 0.2, d).translate(0, 0.85, 0), 0x151515);
	const top = paint(new THREE.BoxGeometry(w, 0.1, d).translate(0, 1.0, 0), 0xa9a9a3);
	return merged([low, band, top]);
}

/** Catadioptre rectangulaire sur la bande noire de la balise. */
function postReflector(): THREE.BufferGeometry {
	const g = new THREE.BoxGeometry(0.06, 0.15, 0.012).translate(0, 0.85, 0.066);
	g.deleteAttribute('uv');
	return g;
}

/** Poteau de glissière. */
function railPost(): THREE.BufferGeometry {
	const g = new THREE.BoxGeometry(0.1, 1.3, 0.08).translate(0, 0.05, 0);
	g.deleteAttribute('uv');
	return g;
}

/** Catadioptre posé sur un poteau de glissière. */
function railReflector(): THREE.BufferGeometry {
	const g = new THREE.BoxGeometry(0.09, 0.07, 0.012).translate(0, 0.66, 0.05);
	g.deleteAttribute('uv');
	return g;
}

/** Panneau à chevrons : poteau et panneau carré de 0,55 m. */
function board(): THREE.BufferGeometry {
	const pole = new THREE.BoxGeometry(0.07, 1.5, 0.07).translate(0, 0.45, -0.05);
	const plate = new THREE.BoxGeometry(0.55, 0.55, 0.03).translate(0, 1.25, 0);
	pole.deleteAttribute('uv');
	plate.deleteAttribute('uv');
	return merged([pole, plate]);
}

/** Chevron blanc, pointe vers +X (virage à droite) ou -X. */
function chevron(dir: 1 | -1): THREE.BufferGeometry {
	const s = new THREE.Shape();
	const pts: [number, number][] = [
		[-0.13, 0.21],
		[-0.03, 0.21],
		[0.12, 0],
		[-0.03, -0.21],
		[-0.13, -0.21],
		[0.02, 0],
	];
	const P = pts.map(([x, y]) => new THREE.Vector2(x * dir, y));
	if (dir < 0) P.reverse();
	s.setFromPoints(P);
	const g = new THREE.ShapeGeometry(s).translate(0, 1.25, 0.017);
	g.deleteAttribute('uv');
	return g;
}

/** Barrière du cul-de-sac : lisse à bandes rouges et blanches, deux poteaux. Largeur totale `w`. */
export function barrier(w: number): THREE.BufferGeometry {
	const parts: THREE.BufferGeometry[] = [];
	const n = Math.max(4, Math.round(w / 0.5));
	const seg = w / n;
	for (let i = 0; i < n; i++) {
		const x = -w / 2 + seg * (i + 0.5);
		parts.push(paint(new THREE.BoxGeometry(seg, 0.25, 0.06).translate(x, 0.8, 0), i % 2 ? 0xb8b8b2 : 0x9a1a16));
	}
	for (const x of [-w / 2 + 0.15, w / 2 - 0.15]) parts.push(paint(new THREE.BoxGeometry(0.1, 1.2, 0.1).translate(x, 0.3, -0.08), 0x8a8a86));
	return merged(parts);
}

export interface Models {
	tree: THREE.BufferGeometry;
	rock: THREE.BufferGeometry;
	post: THREE.BufferGeometry;
	postReflector: THREE.BufferGeometry;
	railPost: THREE.BufferGeometry;
	railReflector: THREE.BufferGeometry;
	board: THREE.BufferGeometry;
	chevronR: THREE.BufferGeometry;
	chevronL: THREE.BufferGeometry;
	all(): THREE.BufferGeometry[];
}

export function createModels(): Models {
	const m = {
		tree: tree(),
		rock: rock(),
		post: post(),
		postReflector: postReflector(),
		railPost: railPost(),
		railReflector: railReflector(),
		board: board(),
		chevronR: chevron(1),
		chevronL: chevron(-1),
	};
	return { ...m, all: () => Object.values(m) };
}
