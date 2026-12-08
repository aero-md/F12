// Herbe au sol : touffes de brins instanciées, une par dalle de terrain, construites à la demande près
// de la voiture et libérées en s'éloignant. Seulement sur le terrain en herbe : jamais sur la
// chaussée, le gravier ni la rampe, ni sur les facettes rocheuses. Denses le long des accotements et
// dans les clairières, clairsemées sous les arbres, plus hautes en lisière.
//
// Fondu en distance sans apparition : chaque touffe a un rang r ∈ [0, 1) et disparaît (elle rentre
// dans le sol) à une distance R·(0,3 + 0,7·(1 − r)) de la caméra. Les touffes sont rangées par rang
// croissant, donc le CPU ne dessine que le préfixe utile (instanceCount) selon la distance de la dalle.
// Au loin, les touffes restantes s'élargissent (pas de brins sous le pixel qui scintillent).
// Pas d'ombre portée ; éclairage (phares compris) et brouillard de three via MeshLambertMaterial.
import * as THREE from 'three';
import { shared } from '../core/shared';
import type { Ctx } from './context';
import { clamp01, gnoise2, hash, mulberry32, smoothstep, unit } from './noise';
import { A, RES, STEP, TILE, type Tile, sampleGrid } from './tile';
import { WORLD_TUNE } from './tuning';

/** Rangs regroupés en BK paquets (tri par dénombrement) : préfixe dessiné un peu conservateur. */
const BK = 128;
/** Marge (m) entre la voiture (focus) et la caméra, qui peut être derrière. */
const MARGIN = 12;
/** Pas d'herbe à moins de ça du bord de l'accotement (la rampe dessinée avec la chaussée fait 1 m). */
export const GRASS_E_MIN = 1.0;
/** Facettes plus raides que ça (normale.y) : roche, pas d'herbe. */
export const GRASS_NY_MIN = 0.8;

export interface GrassPatch {
	/** null : dalle sans herbe (tout en forêt, en roche ou sous la route). */
	group: THREE.Group | null;
	mesh: THREE.Mesh | null;
	geo: THREE.InstancedBufferGeometry | null;
	/** Nombre de touffes, rangées par rang croissant. */
	n: number;
	/** off[b] = nombre de touffes dont le paquet de rang est < b. */
	off: Uint32Array;
	/** Positions locales (x, y, z) et paramètres, pour les tests. */
	g0: Float32Array;
}

export interface GrassAssets {
	tuft: THREE.BufferGeometry;
	material: THREE.MeshLambertMaterial;
	/** Portée (m) : uniform partagé par toutes les dalles. */
	uRange: { value: number };
	/** Multiplicateurs de hauteur et de vent (réglages). */
	uHeight: { value: number };
	uWind: { value: number };
	dispose(): void;
}

/** Touffe de 7 brins (un triangle chacun), hauteur unitaire en y, largeurs et inclinaisons en m. */
function tuftGeometry(): THREE.BufferGeometry {
	const rnd = mulberry32(0x7a5f);
	const B = 7;
	const pos = new Float32Array(B * 9);
	const nor = new Float32Array(B * 9);
	const col = new Float32Array(B * 9);
	const a = new THREE.Vector3();
	const b = new THREE.Vector3();
	const n = new THREE.Vector3();
	for (let i = 0; i < B; i++) {
		const ang = (i / B) * Math.PI * 2 + (rnd() - 0.5) * 0.8;
		const r = 0.02 + 0.09 * rnd();
		const rx = Math.cos(ang) * r;
		const rz = Math.sin(ang) * r;
		const face = rnd() * Math.PI;
		const fx = Math.cos(face);
		const fz = Math.sin(face);
		const w = 0.02 + 0.012 * rnd();
		const lean = 0.05 + 0.14 * rnd();
		const tip = 0.65 + 0.35 * rnd();
		const tx = rx + Math.cos(ang) * lean;
		const tz = rz + Math.sin(ang) * lean;
		const v = [rx - fx * w, 0, rz - fz * w, rx + fx * w, 0, rz + fz * w, tx, tip, tz];
		pos.set(v, i * 9);
		// Normale du brin (à hauteur typique de 0,35 m), la face qui regarde vers le haut.
		a.set(v[3] - v[0], 0, v[5] - v[2]);
		b.set(tx - v[0], tip * 0.35, tz - v[2]);
		n.crossVectors(a, b).normalize();
		if (n.y < 0) n.negate();
		const shade = 0.85 + 0.25 * rnd();
		for (let k = 0; k < 3; k++) {
			nor.set([n.x, n.y, n.z], i * 9 + k * 3);
			const c = (k === 2 ? 1 : 0.3) * shade;
			col.set([c, c, c], i * 9 + k * 3);
		}
	}
	const g = new THREE.BufferGeometry();
	g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
	g.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
	g.setAttribute('color', new THREE.BufferAttribute(col, 3));
	return g;
}

export function createGrassAssets(): GrassAssets {
	const uRange = { value: 0 };
	const uHeight = { value: 1 };
	const uWind = { value: 1 };
	const uLush = { value: new THREE.Color(0x3e5a2b) };
	const uDry = { value: new THREE.Color(0x77703e) };
	const material = new THREE.MeshLambertMaterial({ vertexColors: true, side: THREE.DoubleSide });
	material.name = 'world.grass';
	material.onBeforeCompile = (shader) => {
		shader.uniforms.uTime = shared.uTime;
		shader.uniforms.uRange = uRange;
		shader.uniforms.uGrassH = uHeight;
		shader.uniforms.uWind = uWind;
		shader.uniforms.uGrassA = uLush;
		shader.uniforms.uGrassB = uDry;
		shader.vertexShader = shader.vertexShader
			.replace(
				'#include <common>',
				`#include <common>
				attribute vec4 aG0; // x, y, z locaux, cap
				attribute vec4 aG1; // hauteur, sécheresse, teinte, rang
				uniform float uTime;
				uniform float uRange;
				uniform float uGrassH;
				uniform float uWind;
				uniform vec3 uGrassA;
				uniform vec3 uGrassB;`,
			)
			.replace(
				'#include <color_vertex>',
				`#include <color_vertex>
				vColor.rgb *= mix( uGrassA, uGrassB, aG1.y ) * aG1.z;`,
			)
			.replace(
				'#include <beginnormal_vertex>',
				`float gCs = cos( aG0.w );
				float gSn = sin( aG0.w );
				mat2 gRot = mat2( gCs, gSn, -gSn, gCs );
				vec3 objectNormal = vec3( normal );
				objectNormal.xz = gRot * objectNormal.xz;`,
			)
			.replace(
				'#include <begin_vertex>',
				`vec3 gWorld = ( modelMatrix * vec4( aG0.xyz, 1.0 ) ).xyz;
				float gD = length( gWorld.xz - cameraPosition.xz );
				float gCut = uRange * ( 0.3 + 0.7 * ( 1.0 - aG1.w ) );
				float gVis = 1.0 - smoothstep( gCut * 0.7, gCut, gD );
				float gWide = 1.0 + max( gD - 8.0, 0.0 ) * 0.045;
				float gH = aG1.x * gVis * uGrassH;
				vec3 transformed = vec3( position );
				transformed.xz = gRot * transformed.xz * ( gWide * gVis );
				transformed.y *= gH;
				float gPh = dot( gWorld.xz, vec2( 0.31, 0.19 ) ) - uTime * 1.9;
				float gGust = 0.55 + 0.45 * sin( dot( gWorld.xz, vec2( 0.023, 0.017 ) ) - uTime * 0.6 );
				float gSw = ( sin( gPh ) * 0.7 + sin( gPh * 2.17 + 1.3 ) * 0.3 ) * gGust;
				transformed.xz += vec2( 0.87, 0.5 ) * ( position.y * position.y * gH ) * ( 0.22 * gSw + 0.06 ) * uWind;
				transformed += aG0.xyz;`,
			);
		// Brins fins : éclairés surtout comme le sol (normale tirée vers le haut), des deux côtés.
		shader.fragmentShader = shader.fragmentShader.replace(
			'#include <normal_fragment_begin>',
			`#include <normal_fragment_begin>
			normal = normalize( normal + ( viewMatrix * vec4( 0.0, 1.0, 0.0, 0.0 ) ).xyz * 0.9 );`,
		);
	};
	material.customProgramCacheKey = () => 'nightroad-grass';
	const tuft = tuftGeometry();
	return {
		tuft,
		material,
		uRange,
		uHeight,
		uWind,
		dispose() {
			tuft.dispose();
			material.dispose();
		},
	};
}

const GN = new THREE.Vector3();

/**
 * Construit l'herbe d'une dalle terminée (hauteurs, distances, forêt connues). Étapes de 4 rangées.
 * Le résultat est posé dans t.grass et ajouté au groupe de la dalle.
 */
export function* buildGrass(ctx: Ctx, t: Tile, assets: GrassAssets): Generator<void, void, void> {
	const dens = ctx.q.grassDensity * WORLD_TUNE.densité;
	const x0 = t.tx * TILE;
	const z0 = t.tz * TILE;
	const sd = (ctx.seed ^ 0x6a55) >>> 0;
	let cap = 2048;
	let n = 0;
	let G0 = new Float32Array(cap * 4);
	let G1 = new Float32Array(cap * 4);
	const { e, f, r, l, h } = t;
	for (let j = 0; j < RES; j++) {
		for (let i = 0; i < RES; i++) {
			const k = (j + 1) * A + (i + 1);
			const e00 = e[k];
			const e10 = e[k + 1];
			const e01 = e[k + A];
			const e11 = e[k + A + 1];
			if (Math.max(e00, e10, e01, e11) < GRASS_E_MIN) continue;
			const ea = (e00 + e10 + e01 + e11) / 4;
			const fa = (f[k] + f[k + 1] + f[k + A] + f[k + A + 1]) / 4;
			const ra = (r[k] + r[k + 1] + r[k + A] + r[k + A + 1]) / 4;
			const la = (l[k] + l[k + 1] + l[k + A] + l[k + A + 1]) / 4;
			const gx = (h[k + 1] - h[k] + h[k + A + 1] - h[k + A]) / (2 * STEP);
			const gz = (h[k + A] - h[k] + h[k + A + 1] - h[k + 1]) / (2 * STEP);
			const slope = Math.sqrt(gx * gx + gz * gz);
			const cx = x0 + (i + 0.5) * STEP;
			const cz = z0 + (j + 0.5) * STEP;
			const near = 1 - smoothstep(3, 16, ea);
			const high = smoothstep(25, 80, ra);
			let d = (0.45 + 2.8 * near) * (1 - 0.8 * fa);
			d *= 0.3 + 1.4 * clamp01(0.5 + 0.9 * gnoise2(sd, cx / 11, cz / 11));
			d *= (1 - 0.7 * high) * smoothstep(0.85, 0.55, slope) * dens;
			if (d <= 0.01) continue;
			const h0 = hash(sd, t.tx * RES + i, t.tz * RES + j);
			const cnt = Math.floor(d * STEP * STEP + unit(h0));
			// Hautes herbes en lisière (côté route de la lisière, sur ~2 m).
			const tall = smoothstep(-2.5, -0.8, la) * (1 - smoothstep(0.5, 2.5, la));
			for (let q = 0; q < cnt; q++) {
				const hq = hash(h0, q, 0x77);
				const u = unit(hq);
				const v = unit(hash(hq, 1));
				const ee = (e00 * (1 - u) + e10 * u) * (1 - v) + (e01 * (1 - u) + e11 * u) * v;
				if (ee < GRASS_E_MIN) continue;
				const y = sampleGrid(h, i + u, j + v, GN);
				if (GN.y < GRASS_NY_MIN) continue;
				if (n === cap) {
					cap *= 2;
					const a = new Float32Array(cap * 4);
					a.set(G0);
					G0 = a;
					const b = new Float32Array(cap * 4);
					b.set(G1);
					G1 = b;
				}
				const o = n * 4;
				G0[o] = (i + u) * STEP;
				G0[o + 1] = y - 0.04;
				G0[o + 2] = (j + v) * STEP;
				G0[o + 3] = unit(hash(hq, 2)) * Math.PI * 2;
				G1[o] = (0.2 + 0.25 * unit(hash(hq, 3))) * (1 + 1.2 * tall) * (1 - 0.3 * fa);
				G1[o + 1] = clamp01(0.15 + 0.45 * unit(hash(hq, 4)) + 0.45 * high);
				G1[o + 2] = (0.78 + 0.35 * unit(hash(hq, 5))) * (1 - 0.35 * fa);
				G1[o + 3] = unit(hash(hq, 6));
				n++;
			}
		}
		if (j % 4 === 3) yield;
	}

	// Tri par dénombrement sur le rang.
	const off = new Uint32Array(BK + 1);
	for (let i = 0; i < n; i++) off[Math.min(BK - 1, Math.floor(G1[i * 4 + 3] * BK)) + 1]++;
	for (let b = 0; b < BK; b++) off[b + 1] += off[b];
	const fill = off.slice(0, BK);
	const S0 = new Float32Array(n * 4);
	const S1 = new Float32Array(n * 4);
	let minY = Infinity;
	let maxY = -Infinity;
	for (let i = 0; i < n; i++) {
		const b = Math.min(BK - 1, Math.floor(G1[i * 4 + 3] * BK));
		const o = fill[b]++ * 4;
		for (let c = 0; c < 4; c++) {
			S0[o + c] = G0[i * 4 + c];
			S1[o + c] = G1[i * 4 + c];
		}
		if (G0[i * 4 + 1] < minY) minY = G0[i * 4 + 1];
		if (G0[i * 4 + 1] > maxY) maxY = G0[i * 4 + 1];
	}
	if (n === 0) {
		t.grass = { group: null, mesh: null, geo: null, n: 0, off, g0: S0 };
		return;
	}

	const geo = new THREE.InstancedBufferGeometry();
	for (const name of ['position', 'normal', 'color']) geo.setAttribute(name, assets.tuft.getAttribute(name).clone());
	geo.setAttribute('aG0', new THREE.InstancedBufferAttribute(S0, 4));
	geo.setAttribute('aG1', new THREE.InstancedBufferAttribute(S1, 4));
	geo.instanceCount = 0;
	// Sphère englobante locale : la dalle, hautes herbes et élargissement au loin compris.
	const cy = (minY + maxY) / 2;
	geo.boundingSphere = new THREE.Sphere(new THREE.Vector3(TILE / 2, cy, TILE / 2), Math.hypot(TILE / 2, TILE / 2, (maxY - minY) / 2) + 2);
	const mesh = new THREE.Mesh(geo, assets.material);
	mesh.name = 'grass';
	mesh.position.set(x0, 0, z0);
	mesh.castShadow = false;
	mesh.receiveShadow = true;
	mesh.visible = false;
	const group = new THREE.Group();
	group.name = 'grass';
	group.add(mesh);
	t.group.add(group);
	t.grass = { group, mesh, geo, n, off, g0: S0 };
}

/** Distance (m) dans le plan entre (x, z) et le carré de la dalle. */
export function tileDistance(t: Tile, x: number, z: number): number {
	const x0 = t.tx * TILE;
	const z0 = t.tz * TILE;
	const dx = Math.max(x0 - x, 0, x - x0 - TILE);
	const dz = Math.max(z0 - z, 0, z - z0 - TILE);
	return Math.sqrt(dx * dx + dz * dz);
}

/** Préfixe à dessiner pour une dalle à `dist` m de la voiture (portée `range`). Sans allocation. */
export function grassLod(p: GrassPatch, dist: number, range: number) {
	if (!p.mesh || !p.geo) return;
	const d = Math.max(0, dist - MARGIN);
	// Une touffe de rang r reste visible tant que d < R·(0,3 + 0,7·(1 − r)), soit r < f.
	const f = range > 0 ? clamp01(1 - (d / range - 0.3) / 0.7) : 0;
	const c = f >= 1 ? p.n : p.off[Math.min(BK, Math.ceil(f * BK))];
	p.geo.instanceCount = c;
	p.mesh.visible = c > 0;
}

/** Libère l'herbe d'une dalle (elle sera reconstruite à l'identique si on revient). */
export function disposeGrass(t: Tile) {
	if (t.grassJob) t.grassJob.dead = true;
	t.grassJob = null;
	const p = t.grass;
	if (!p) return;
	p.geo?.dispose();
	p.group?.removeFromParent();
	t.grass = null;
}
