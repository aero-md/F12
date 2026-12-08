// Traces de pneus : un ruban par roue qui glisse, posé sur le point de contact.
// Un seul maillage (un appel de dessin) pour les 4 roues : tampon circulaire de quads indépendants,
// plus 4 quads « vivants » (un par roue) qui suivent la roue à chaque frame jusqu'à ce que le segment
// soit assez long pour être validé dans l'anneau. Rien n'est alloué par frame : seuls les octets
// touchés partent au GPU (plages de mise à jour réutilisées).
// Matériau standard (phares, brouillard et ombres de three) : la gomme se voit sous les phares.
import * as THREE from 'three';
import { shared } from '../core/shared';
import type { CarState, Surface } from '../core/types';
import { MARK_ALPHA, MARK_COLOR, MAX_SEGMENTS, markStrength, type FxPreset, TRACES } from './tune';

/** pos(3) normale(3) couleur(3) aMark(4) = (opacité, n° de segment, naissance, u en travers). */
export const STRIDE = 13;
const VERTS = 4;
const LIVE = 4;
/** Saut au-delà duquel on considère que la roue a été téléportée (replacement, nouvelle route). */
const MAX_JUMP = 4;
/** Hauteur au-dessus du sol, m (le polygonOffset fait le reste). */
const LIFT = 0.015;
/** Hystérésis : une trace commencée continue jusqu'à seuil − HYST. */
const HYST = 0.04;

interface Range {
	start: number;
	count: number;
}

interface WheelTrack {
	active: boolean;
	hasEdges: boolean;
	start: THREE.Vector3;
	startL: THREE.Vector3;
	startR: THREE.Vector3;
	startAlpha: number;
	startBirth: number;
	startColor: THREE.Color;
	endL: THREE.Vector3;
	endR: THREE.Vector3;
	endAlpha: number;
	endColor: THREE.Color;
	/** Le quad vivant de la roue est dessiné. */
	live: boolean;
}

const newTrack = (): WheelTrack => ({
	active: false,
	hasEdges: false,
	start: new THREE.Vector3(),
	startL: new THREE.Vector3(),
	startR: new THREE.Vector3(),
	startAlpha: 0,
	startBirth: 0,
	startColor: new THREE.Color(),
	endL: new THREE.Vector3(),
	endR: new THREE.Vector3(),
	endAlpha: 0,
	endColor: new THREE.Color(),
	live: false,
});

const VERT_PARS = /* glsl */ `
attribute vec4 aMark;
uniform float uTime;
uniform float uFxHead;
uniform float uFxCap;
uniform float uFxLife;
uniform float uFxNear;
uniform float uFxFar;
varying vec2 vFxMark;`;

const VERT = /* glsl */ `
{
	vec4 fxW = modelMatrix * vec4( transformed, 1.0 );
	// Anneau : les segments les plus anciens s'effacent avant d'être réécrits.
	float fxFade = 1.0 - smoothstep( uFxCap * 0.7, uFxCap, uFxHead - aMark.y );
	// Âge, puis distance à la caméra (moins de scintillement des rubans fins au loin).
	fxFade *= 1.0 - smoothstep( uFxLife, uFxLife + 60.0, uTime - aMark.z );
	fxFade *= 1.0 - smoothstep( uFxNear, uFxFar, distance( fxW.xyz, cameraPosition ) );
	vFxMark = vec2( aMark.x * fxFade, aMark.w );
}`;

const FRAG_PARS = /* glsl */ `
varying vec2 vFxMark;`;

const FRAG = /* glsl */ `
{
	float fxU = vFxMark.y;
	// Bords doux, quatre sillons de bande de roulement.
	float fxEdge = smoothstep( 0.0, 0.2, fxU ) * smoothstep( 1.0, 0.8, fxU );
	float fxGroove = 0.8 + 0.2 * sin( fxU * 25.1327 );
	diffuseColor.a *= vFxMark.x * fxEdge * fxGroove;
}`;

export interface Traces {
	readonly mesh: THREE.Mesh;
	update(state: Readonly<CarState>, up: THREE.Vector3, now: number): void;
	configure(p: Readonly<FxPreset>): void;
	clear(): void;
	dispose(): void;
	/** Pour les tests : segments validés depuis le dernier clear. */
	readonly committed: number;
	readonly array: Float32Array;
}

export function createTraces(preset: Readonly<FxPreset>): Traces {
	const slots = LIVE + MAX_SEGMENTS;
	const array = new Float32Array(slots * VERTS * STRIDE);
	const buffer = new THREE.InterleavedBuffer(array, STRIDE).setUsage(THREE.DynamicDrawUsage);
	const geometry = new THREE.BufferGeometry();
	geometry.setAttribute('position', new THREE.InterleavedBufferAttribute(buffer, 3, 0));
	geometry.setAttribute('normal', new THREE.InterleavedBufferAttribute(buffer, 3, 3));
	geometry.setAttribute('color', new THREE.InterleavedBufferAttribute(buffer, 3, 6));
	geometry.setAttribute('aMark', new THREE.InterleavedBufferAttribute(buffer, 4, 9));
	const index = new Uint32Array(slots * 6);
	for (let q = 0; q < slots; q++) {
		const v = q * 4;
		// Sommets : 0 début gauche, 1 début droite, 2 fin gauche, 3 fin droite (face vers le haut).
		index.set([v, v + 1, v + 2, v + 2, v + 1, v + 3], q * 6);
	}
	geometry.setIndex(new THREE.BufferAttribute(index, 1));

	const uniforms = {
		uFxHead: { value: 0 },
		uFxCap: { value: preset.traceSegments },
		uFxLife: { value: TRACES.vie },
		uFxNear: { value: preset.fadeNear },
		uFxFar: { value: preset.fadeFar },
	};
	const material = new THREE.MeshStandardMaterial({
		name: 'fx.traces',
		color: 0xffffff,
		vertexColors: true,
		roughness: 0.82,
		metalness: 0,
		transparent: true,
		depthWrite: false,
		polygonOffset: true,
		polygonOffsetFactor: -4,
		polygonOffsetUnits: -8,
	});
	material.onBeforeCompile = (shader) => {
		Object.assign(shader.uniforms, uniforms);
		shader.uniforms.uTime = shared.uTime;
		shader.vertexShader = shader.vertexShader
			.replace('#include <common>', `#include <common>\n${VERT_PARS}`)
			.replace('#include <project_vertex>', `#include <project_vertex>\n${VERT}`);
		shader.fragmentShader = shader.fragmentShader
			.replace('#include <common>', `#include <common>\n${FRAG_PARS}`)
			.replace('#include <color_fragment>', `#include <color_fragment>\n${FRAG}`);
	};
	material.customProgramCacheKey = () => 'nightroad-fx-traces';

	const mesh = new THREE.Mesh(geometry, material);
	mesh.name = 'fx.traces';
	mesh.frustumCulled = false;
	mesh.receiveShadow = true;
	// Premier des transparents : sous la fumée et tout le reste.
	mesh.renderOrder = -1;

	const tracks = [newTrack(), newTrack(), newTrack(), newTrack()];
	const colors: Record<Surface, THREE.Color> = {
		asphalt: new THREE.Color(),
		gravel: new THREE.Color(),
		grass: new THREE.Color(),
	};
	for (const s of Object.keys(colors) as Surface[]) colors[s].setHex(MARK_COLOR[s]);

	let cap = preset.traceSegments;
	let segLen = preset.segmentLength;
	let cfgNear = preset.fadeNear;
	let cfgFar = preset.fadeFar;
	geometry.setDrawRange(0, (LIVE + cap) * 6);
	let head = 0; // n° du prochain segment validé (croissant)
	let committed = 0;
	// Plages de mise à jour réutilisées (en flottants) : quads vivants, anneau (deux si bouclage).
	const liveRange: Range = { start: 0, count: LIVE * VERTS * STRIDE };
	const ringA: Range = { start: 0, count: 0 };
	const ringB: Range = { start: 0, count: 0 };
	let dirtyFirst = -1; // premier n° de segment écrit cette frame
	let dirtyCount = 0;
	let liveDirty = false;

	const dir = new THREE.Vector3();
	const side = new THREE.Vector3();
	const tmpL = new THREE.Vector3();
	const tmpR = new THREE.Vector3();

	function writeVertex(o: number, p: THREE.Vector3, up: THREE.Vector3, c: THREE.Color, alpha: number, seq: number, birth: number, u: number) {
		array[o] = p.x + up.x * LIFT;
		array[o + 1] = p.y + up.y * LIFT;
		array[o + 2] = p.z + up.z * LIFT;
		array[o + 3] = up.x;
		array[o + 4] = up.y;
		array[o + 5] = up.z;
		array[o + 6] = c.r;
		array[o + 7] = c.g;
		array[o + 8] = c.b;
		array[o + 9] = alpha;
		array[o + 10] = seq;
		array[o + 11] = birth;
		array[o + 12] = u;
	}

	function writeQuad(slot: number, t: WheelTrack, up: THREE.Vector3, seq: number, now: number) {
		const o = slot * VERTS * STRIDE;
		writeVertex(o, t.startL, up, t.startColor, t.startAlpha, seq, t.startBirth, 0);
		writeVertex(o + STRIDE, t.startR, up, t.startColor, t.startAlpha, seq, t.startBirth, 1);
		writeVertex(o + 2 * STRIDE, t.endL, up, t.endColor, t.endAlpha, seq, now, 0);
		writeVertex(o + 3 * STRIDE, t.endR, up, t.endColor, t.endAlpha, seq, now, 1);
	}

	function hideLive(i: number) {
		const t = tracks[i];
		if (!t.live) return;
		t.live = false;
		const o = i * VERTS * STRIDE;
		array.fill(0, o, o + VERTS * STRIDE);
		liveDirty = true;
	}

	function commit(t: WheelTrack, up: THREE.Vector3, now: number) {
		const slot = LIVE + (head % cap);
		writeQuad(slot, t, up, head, now);
		if (dirtyFirst < 0) dirtyFirst = head;
		dirtyCount++;
		head++;
		committed++;
	}

	function pushRanges() {
		const upd = buffer.updateRanges as Range[];
		if (liveDirty) {
			upd.push(liveRange);
			liveDirty = false;
		}
		if (dirtyFirst >= 0) {
			const n = Math.min(dirtyCount, cap);
			const first = dirtyCount > cap ? head - cap : dirtyFirst;
			const a = first % cap;
			const quad = VERTS * STRIDE;
			const inA = Math.min(n, cap - a);
			ringA.start = (LIVE + a) * quad;
			ringA.count = inA * quad;
			upd.push(ringA);
			if (n > inA) {
				ringB.start = LIVE * quad;
				ringB.count = (n - inA) * quad;
				upd.push(ringB);
			}
			dirtyFirst = -1;
			dirtyCount = 0;
		}
		if (upd.length) buffer.version++;
	}

	return {
		mesh,
		get committed() {
			return committed;
		},
		array,
		update(state, up, now) {
			const thr = TRACES.seuil;
			for (let i = 0; i < 4; i++) {
				const w = state.wheels[i];
				const t = tracks[i];
				const s = w.grounded ? markStrength(w.slip, t.active ? thr - HYST : thr) : 0;
				if (s <= 0) {
					if (t.active) {
						// Fin du ruban : on valide le bout restant s'il a une longueur.
						if (t.live && t.start.distanceToSquared(w.contact) > 0.0025) commit(t, up, now);
						t.active = false;
					}
					hideLive(i);
					continue;
				}
				const alpha = s * MARK_ALPHA[w.surface];
				const color = colors[w.surface];
				if (!t.active || t.start.distanceToSquared(w.contact) > MAX_JUMP * MAX_JUMP) {
					t.active = true;
					t.hasEdges = false;
					t.start.copy(w.contact);
					t.startAlpha = alpha;
					t.startBirth = now;
					t.startColor.copy(color);
					hideLive(i);
					continue;
				}
				dir.subVectors(w.contact, t.start);
				const len = dir.length();
				if (len < 1e-3) continue;
				dir.divideScalar(len);
				side.crossVectors(dir, up);
				const sl = side.length();
				if (sl < 1e-3) continue;
				side.multiplyScalar((0.5 * TRACES.largeur) / sl);
				tmpL.subVectors(w.contact, side);
				tmpR.addVectors(w.contact, side);
				if (!t.hasEdges) {
					t.startL.subVectors(t.start, side);
					t.startR.addVectors(t.start, side);
					t.hasEdges = true;
				}
				t.endL.copy(tmpL);
				t.endR.copy(tmpR);
				t.endAlpha = alpha;
				t.endColor.copy(color);
				if (len >= segLen) {
					commit(t, up, now);
					t.start.copy(w.contact);
					t.startL.copy(t.endL);
					t.startR.copy(t.endR);
					t.startAlpha = alpha;
					t.startBirth = now;
					t.startColor.copy(color);
					hideLive(i);
				} else {
					writeQuad(i, t, up, head, now);
					t.live = true;
					liveDirty = true;
				}
			}
			uniforms.uFxHead.value = head;
			uniforms.uFxCap.value = cap;
			uniforms.uFxLife.value = TRACES.vie;
			uniforms.uFxNear.value = TRACES.distance * cfgNear;
			uniforms.uFxFar.value = TRACES.distance * cfgFar;
			material.opacity = TRACES.opacite;
			pushRanges();
		},
		configure(p) {
			cfgNear = p.fadeNear;
			cfgFar = p.fadeFar;
			segLen = p.segmentLength;
			if (p.traceSegments !== cap) {
				cap = p.traceSegments;
				geometry.setDrawRange(0, (LIVE + cap) * 6);
				this.clear();
			}
		},
		clear() {
			array.fill(0);
			(buffer.updateRanges as Range[]).length = 0;
			buffer.needsUpdate = true;
			for (const t of tracks) {
				t.active = false;
				t.live = false;
				t.hasEdges = false;
			}
			head = 0;
			committed = 0;
			dirtyFirst = -1;
			dirtyCount = 0;
			liveDirty = false;
			uniforms.uFxHead.value = 0;
		},
		dispose() {
			mesh.removeFromParent();
			geometry.dispose();
			material.dispose();
		},
	};
}
