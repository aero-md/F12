// Zone « route » : tracé infini, terrain, décor, streaming. main.ts importe exactement cet export :
//   export const createWorld: CreateWorld  (voir core/types.ts)
import * as THREE from 'three';
import type { CreateWorld, Ground, Quality, World } from '../core/types';
import { newGround, newRoadFrame, newRoadProjection } from '../core/util';
import { CHUNK, type Chunk, buildChunk, createChunk, disposeChunk } from './chunk';
import { type Ctx, QUALITY } from './context';
import { buildGrass, createGrassAssets, disposeGrass, grassLod, tileDistance } from './grass';
import { createMaterials } from './materials';
import { createModels } from './models';
import { Profile, SKIRT_DROP, SKIRT_W } from './profile';
import { Terrain } from './terrain';
import { createDetailTexture } from './textures';
import { WORLD_TUNE, onGrassRebuild } from './tuning';
import { GATHER, STEP, TILE, type Tile, buildTile, createTile, disposeTile, sampleGrid, tileKey } from './tile';
import { CS, DS, S_START, Track } from './track';

/** Garde derrière la voiture, m. */
const BEHIND = 150;
/** Au-delà de cet écart d'abscisse, deux tronçons sont garantis à plus de ~420 m (tests/world). */
const FAR_S = 1600;
/** Budget de génération par frame, ms. */
const BUDGET = 2.5;
const BUDGET_URGENT = 10;
const BUDGET_FIRST = 400;
/** Une tâche plus proche que ça (m) et pas finie : on pousse le budget. */
const URGENT = 110;
/** Herbe : construite en deçà de portée + GRASS_IN, libérée au-delà de portée + GRASS_OUT (m). */
const GRASS_IN = 60;
const GRASS_OUT = 110;

interface Job {
	gen: Generator<void, void, void>;
	prio: number;
	chunk?: Chunk;
	tile?: Tile;
	/** Herbe de cette dalle. */
	grass?: Tile;
	dead: boolean;
}

interface ChunkRec {
	chunk: Chunk;
	tiles: number[];
	job: Job;
}

export const createWorld: CreateWorld = ({ seed, quality }) => {
	seed >>>= 0;
	const track = new Track(seed);
	const profile = new Profile(seed, track);
	const terrain = new Terrain(track, profile, seed);
	const detail = createDetailTexture(QUALITY[quality].aniso);
	const mats = createMaterials(detail);
	const models = createModels();
	const grassAssets = createGrassAssets();
	const ctx: Ctx = { seed, track, profile, terrain, mats, models, grass: grassAssets, q: QUALITY[quality] };

	const object = new THREE.Group();
	object.name = 'world';
	const chunks = new Map<number, ChunkRec>();
	const tiles = new Map<number, Tile>();
	/** Les dalles chargées, en tableau (parcouru à chaque frame sans itérateur). */
	const tileArr: Tile[] = [];
	let tilesDirty = false;
	const tileJobs = new Map<number, Job>();
	let jobs: Job[] = [];
	let focusS = 10;
	const focus = new THREE.Vector3();
	let first = true;
	let lastFocusOk = false;

	/* ── Streaming ─────────────────────────────────────────────────────────── */

	function tilesFor(c: Chunk): number[] {
		const R = ctx.q.band + TILE * 0.71;
		const keys = new Set<number>();
		for (let s = c.s0; s <= c.s1 + 1e-6; s += DS * CS) {
			track.evalAt(s);
			const x = track.ex;
			const z = track.ez;
			for (let tx = Math.floor((x - R) / TILE); tx <= Math.floor((x + R) / TILE); tx++) {
				for (let tz = Math.floor((z - R) / TILE); tz <= Math.floor((z + R) / TILE); tz++) {
					const cx = (tx + 0.5) * TILE - x;
					const cz = (tz + 0.5) * TILE - z;
					if (cx * cx + cz * cz <= R * R) keys.add(tileKey(tx, tz));
				}
			}
		}
		return [...keys];
	}

	function loadChunk(k: number) {
		const chunk = createChunk(k);
		object.add(chunk.group);
		const job: Job = { gen: buildChunk(ctx, chunk), prio: 0, chunk, dead: false };
		jobs.push(job);
		const keys = tilesFor(chunk);
		for (const key of keys) {
			let t = tiles.get(key);
			if (!t) {
				const tx = Math.floor(key / 65536) - 32768;
				const tz = (key % 65536) - 32768;
				t = createTile(tx, tz);
				tiles.set(key, t);
				tilesDirty = true;
				object.add(t.group);
				const tj: Job = { gen: buildTile(ctx, t), prio: 0, tile: t, dead: false };
				tileJobs.set(key, tj);
				jobs.push(tj);
			}
			t.refs++;
		}
		chunks.set(k, { chunk, tiles: keys, job });
	}

	function unloadChunk(k: number) {
		const rec = chunks.get(k);
		if (!rec) return;
		rec.job.dead = true;
		disposeChunk(rec.chunk);
		for (const key of rec.tiles) {
			const t = tiles.get(key);
			if (!t) continue;
			if (--t.refs <= 0) {
				const tj = tileJobs.get(key);
				if (tj) tj.dead = true;
				tileJobs.delete(key);
				disposeTile(t);
				tiles.delete(key);
				tilesDirty = true;
			}
		}
		chunks.delete(k);
	}

	function unloadAll() {
		for (const k of [...chunks.keys()]) unloadChunk(k);
		jobs = [];
	}

	function runJobs(budget: number, maxPrio: number) {
		const t0 = performance.now();
		while (jobs.length) {
			const j = jobs[0];
			if (j.dead) {
				jobs.shift();
				continue;
			}
			if (j.prio > maxPrio) break;
			const r = j.gen.next();
			if (r.done) {
				jobs.shift();
				if (j.tile) tileJobs.delete(j.tile.key);
				if (j.grass) j.grass.grassJob = null;
			}
			if (performance.now() - t0 > budget) break;
		}
	}

	/**
	 * Herbe des dalles proches : lance la construction en approche, libère en s'éloignant, et règle le
	 * nombre de touffes dessinées selon la distance. Sans allocation hors création/libération.
	 */
	function streamGrass() {
		const T = WORLD_TUNE;
		const gr = ctx.q.grass * T.portée;
		grassAssets.uRange.value = gr;
		grassAssets.uHeight.value = T.hauteur;
		grassAssets.uWind.value = T.vent;
		const du = mats.detail;
		du.uNrBump.value = T.relief;
		du.uNrDetail.value = T.contraste;
		du.uNrScale.value = T.échelle;
		if (tilesDirty) {
			tileArr.length = 0;
			for (const t of tiles.values()) tileArr.push(t);
			tilesDirty = false;
		}
		for (let i = 0; i < tileArr.length; i++) {
			const t = tileArr[i];
			const d = tileDistance(t, focus.x, focus.z);
			if (t.grass) {
				if (gr <= 0 || d > gr + GRASS_OUT) disposeGrass(t);
				else grassLod(t.grass, d, gr);
			} else if (gr > 0 && t.done && !t.grassJob && d < gr + GRASS_IN) {
				const job: Job = { gen: buildGrass(ctx, t, grassAssets), prio: d, grass: t, dead: false };
				t.grassJob = job;
				jobs.push(job);
			}
		}
	}

	// Densité changée dans le panneau de réglage : l'herbe se reconstruit au fil du streaming.
	const offRebuild = onGrassRebuild(() => {
		for (const t of tileArr) disposeGrass(t);
	});

	function sortJobs() {
		for (const j of jobs) {
			if (j.chunk) j.prio = Math.abs((j.chunk.s0 + j.chunk.s1) / 2 - focusS) * 0.8;
			else if (j.tile) {
				const cx = (j.tile.tx + 0.5) * TILE - focus.x;
				const cz = (j.tile.tz + 0.5) * TILE - focus.z;
				j.prio = Math.sqrt(cx * cx + cz * cz);
			} else if (j.grass) j.prio = tileDistance(j.grass, focus.x, focus.z);
		}
		jobs = jobs.filter((j) => !j.dead);
		jobs.sort((a, b) => a.prio - b.prio);
	}

	function locate(p: THREE.Vector3) {
		let s = track.nearestLocal(p.x, p.z, focusS);
		const d = Math.hypot(track.ex - p.x, track.ez - p.z);
		if (d > 60) {
			const g = track.nearestGlobal(p.x, p.z);
			if (Number.isFinite(g) && Math.hypot(track.ex - p.x, track.ez - p.z) < d) s = g;
			else track.refine(p.x, p.z, s, 1);
		}
		return Math.max(0, s);
	}

	/* ── Requêtes ──────────────────────────────────────────────────────────── */

	const probes = new Map<number, Int32Array>();
	function listFor(tx: number, tz: number): Int32Array {
		const key = tileKey(tx, tz);
		const t = tiles.get(key);
		if (t?.list) return t.list;
		let l = probes.get(key);
		if (!l) {
			if (probes.size > 32) probes.clear();
			l = terrain.gather((tx + 0.5) * TILE, (tz + 0.5) * TILE, GATHER);
			probes.set(key, l);
		}
		return l;
	}

	const gFrame = newRoadFrame();
	let gHint = 10;

	/** Rampe au-delà de l'accotement sous le point courant de groundAt (-Infinity sinon). */
	let skirtH = -Infinity;
	const skirtN = new THREE.Vector3();

	/**
	 * Sur la chaussée ou l'accotement de la jambe s ? Remplit out et rend true. Sur la rampe qui borde
	 * l'accotement, note sa hauteur dans skirtH et rend false (le terrain peut passer au-dessus).
	 */
	function onRoad(x: number, z: number, s: number, out: Ground): boolean {
		if (s < S_START) return false;
		const c = Math.cos(track.eth);
		const sn = Math.sin(track.eth);
		const lat = -(x - track.ex) * sn + (z - track.ez) * c;
		const w2 = track.ew / 2;
		const edge = w2 + track.egw;
		const a = Math.abs(lat);
		if (a > edge + SKIRT_W) return false;
		track.frame(s, gFrame);
		const plane = gFrame.position.y + lat * gFrame.right.y;
		if (a <= edge) {
			out.height = plane;
			out.normal.copy(gFrame.up);
			out.surface = a <= w2 ? 'asphalt' : 'gravel';
			return true;
		}
		const h = plane - (SKIRT_DROP * (a - edge)) / SKIRT_W;
		if (h > skirtH) {
			skirtH = h;
			skirtN
				.copy(gFrame.right)
				.multiplyScalar((Math.sign(lat) * SKIRT_DROP) / SKIRT_W)
				.add(gFrame.up)
				.normalize();
		}
		return false;
	}

	const world: World = {
		object,

		update(dt, f) {
			focus.copy(f);
			focusS = locate(focus);
			lastFocusOk = true;
			const q = ctx.q;
			const kMin = Math.max(0, Math.floor((focusS - BEHIND) / CHUNK));
			const kMax = Math.floor((focusS + q.ahead) / CHUNK);
			track.ensure((kMax + 1) * CHUNK + FAR_S);
			for (const k of [...chunks.keys()]) if (k < kMin - 1 || k > kMax + 1) unloadChunk(k);
			for (let k = kMin; k <= kMax; k++) if (!chunks.has(k)) loadChunk(k);

			streamGrass();
			sortJobs();
			if (first || dt === 0) {
				first = false;
				runJobs(BUDGET_FIRST, 2 * URGENT);
				// Les dalles proches viennent d'être finies : leur herbe aussi, pas d'apparition au départ.
				streamGrass();
				sortJobs();
				runJobs(BUDGET_FIRST, 2 * URGENT);
				streamGrass();
			}
			// L'herbe n'est jamais urgente : c'est la première tâche route ou terrain qui décide.
			let urgent = false;
			for (let i = 0; i < jobs.length; i++) {
				if (jobs[i].grass) continue;
				urgent = jobs[i].prio < URGENT;
				break;
			}
			runJobs(urgent ? BUDGET_URGENT : BUDGET, Infinity);
		},

		sample(s, out = newRoadFrame()) {
			return track.frame(s, out);
		},

		project(p, hintS, out = newRoadProjection()) {
			let s: number;
			if (hintS !== undefined && Number.isFinite(hintS)) {
				s = track.nearestLocal(p.x, p.z, hintS);
				const d = Math.hypot(track.ex - p.x, track.ez - p.z);
				if (d > 40) {
					const g = track.nearestGlobal(p.x, p.z);
					if (Number.isFinite(g) && Math.hypot(track.ex - p.x, track.ez - p.z) < d) s = g;
				}
			} else {
				s = track.nearestGlobal(p.x, p.z);
				if (!Number.isFinite(s)) s = track.nearestLocal(p.x, p.z, lastFocusOk ? focusS : 0);
			}
			if (s < 0) s = 0;
			track.frame(s, out.frame);
			const c = Math.cos(track.eth);
			const sn = Math.sin(track.eth);
			out.s = s;
			out.lateral = -(p.x - track.ex) * sn + (p.z - track.ez) * c;
			const edge = track.ew / 2 + track.egw;
			out.wallLeft = -profile.wall(s, -1, edge);
			out.wallRight = profile.wall(s, 1, edge);
			return out;
		},

		groundAt(x, z, out = newGround()) {
			skirtH = -Infinity;
			// 1. Chaussée : recherche locale depuis la dernière abscisse trouvée.
			const s = track.nearestLocal(x, z, gHint);
			const dLocal = Math.hypot(track.ex - x, track.ez - z);
			if (dLocal < 30) gHint = s;
			if (onRoad(x, z, s, out)) return out;

			const tx = Math.floor(x / TILE);
			const tz = Math.floor(z / TILE);
			// Une autre jambe (épingle) peut passer plus près que celle de l'indice.
			if (dLocal > 9) {
				const s2 = track.nearestGlobal(x, z);
				if (Number.isFinite(s2) && onRoad(x, z, s2, out)) {
					gHint = s2;
					return out;
				}
			}

			// 2. Terrain : interpolation des sommets de la dalle, comme le GPU.
			terrainAt(x, z, tx, tz, out);
			// 3. Rampe dessinée avec la chaussée au-delà de l'accotement : on voit (et touche) la plus haute.
			if (skirtH > out.height) {
				out.height = skirtH;
				out.normal.copy(skirtN);
				out.surface = 'gravel';
			}
			return out;
		},

		spawn() {
			const f = track.frame(10, newRoadFrame());
			return {
				position: f.position.clone().addScaledVector(f.right, f.width / 4),
				heading: f.tangent.clone(),
			};
		},

		setQuality(q: Quality) {
			if (ctx.q === QUALITY[q]) return;
			ctx.q = QUALITY[q];
			detail.anisotropy = ctx.q.aniso;
			detail.needsUpdate = true;
			unloadAll();
			first = true;
		},

		dispose() {
			unloadAll();
			for (const m of mats.all()) m.dispose();
			for (const g of models.all()) g.dispose();
			offRebuild();
			grassAssets.dispose();
			detail.dispose();
			object.clear();
		},
	};

	/** Terrain en (x, z) : interpolation des sommets de la dalle, comme le GPU. */
	function terrainAt(x: number, z: number, tx: number, tz: number, out: Ground) {
			const t = tiles.get(tileKey(tx, tz));
			const fx = (x - tx * TILE) / STEP;
			const fz = (z - tz * TILE) / STEP;
			out.surface = 'grass';
			const j = Math.min(Math.max(Math.floor(fz), 0), TILE / STEP - 1);
			if (t && t.rowsDone >= j + 3) {
				out.height = sampleGrid(t.h, fx, fz, out.normal);
				return;
			}
			// Dalle pas encore calculée : mêmes sommets, calculés à la volée.
			const list = listFor(tx, tz);
			const i = Math.min(Math.max(Math.floor(fx), 0), TILE / STEP - 1);
			const x0 = tx * TILE + i * STEP;
			const z0 = tz * TILE + j * STEP;
			const u = fx - i;
			const v = fz - j;
			const h00 = terrain.height(x0, z0, list);
			const h11 = terrain.height(x0 + STEP, z0 + STEP, list);
			let gx: number;
			let gz: number;
			if (v >= u) {
				const h01 = terrain.height(x0, z0 + STEP, list);
				gx = h11 - h01;
				gz = h01 - h00;
			} else {
				const h10 = terrain.height(x0 + STEP, z0, list);
				gx = h10 - h00;
				gz = h11 - h10;
			}
			out.normal.set(-gx / STEP, 1, -gz / STEP).normalize();
			out.height = h00 + gx * u + gz * v;
	}

	return world;
};
