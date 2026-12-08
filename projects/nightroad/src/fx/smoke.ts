// Fumée de glisse : billboards instanciés (un appel de dessin), animés entièrement dans le shader
// (position, taille et fondu sont des fonctions de l'âge). Le CPU n'écrit que les bouffées qui
// naissent, dans un tampon circulaire. Aucune THREE.Light : la fumée est éclairée à la main par les
// phares (uniforms partagés), les feux arrière (rouges, plus forts au freinage, blancs en marche
// arrière), un rebond de la route autour de la voiture et une ambiance lunaire. Brouillard géré.
import * as THREE from 'three';
import { shared } from '../core/shared';
import type { Car, Surface } from '../core/types';
import { MAX_PARTICLES, type FxPreset, SMOKE, SMOKE_COLOR } from './tune';

/** aP = (x, y, z, naissance), aV = (vx, vy, vz, vie), aS = (taille0, taille1, graine, opacité), aC = (r, g, b, montée). */
export const SMOKE_STRIDE = 16;
/** Hauteur de naissance au-dessus du contact, m (≈ moyeu). */
const SPAWN_LIFT = 0.22;
/** Bouffées au plus par roue et par frame (évite les paquets après un à-coup). */
const MAX_PER_FRAME = 6;

const VERT = /* glsl */ `
attribute vec4 aP;
attribute vec4 aV;
attribute vec4 aS;
attribute vec4 aC;
uniform float uTime;
uniform vec3 uWind;
uniform vec3 uHeadlightPos;
uniform vec3 uHeadlightDir;
uniform float uHighBeam;
uniform vec3 uHeadColor;
uniform vec3 uTailPos;
uniform vec3 uTailDir;
uniform vec3 uTailColor;
uniform vec3 uCarPos;
uniform vec3 uSpillColor;
uniform vec3 uAmbient;
varying vec2 vUv;
varying vec3 vCol;
varying float vAlpha;
varying float vSoft;
#include <fog_pars_vertex>

// Lobe avant : la fumée entre la source et l'œil s'illumine (contre-jour des feux arrière).
float fxPhase( vec3 ld, vec3 v ) {
	float c = max( dot( ld, v ), 0.0 );
	return 0.55 + 1.6 * c * c * c;
}

void main() {
	float age = uTime - aP.w;
	float life = aV.w;
	float t = age / max( life, 1e-3 );
	if ( t < 0.0 || t >= 1.0 || aS.w <= 0.0 ) {
		gl_Position = vec4( 2.0, 2.0, 2.0, 1.0 ); // hors champ : rien à rastériser
		return;
	}
	float seed = aS.z;
	// Traînée exponentielle : la vitesse de naissance s'éteint en ~0,7 s.
	const float k = 1.5;
	vec3 c = aP.xyz + aV.xyz * ( 1.0 - exp( -k * age ) ) / k;
	c.y += ${SPAWN_LIFT.toFixed(2)} + aC.w * age;
	c += uWind * age;
	c.xz += 0.3 * t * vec2( sin( age * 1.1 + seed * 6.283 ), cos( age * 0.9 + seed * 4.1 ) );
	float g = 1.0 - ( 1.0 - t ) * ( 1.0 - t );
	float size = mix( aS.x, aS.y, g );
	float ang = seed * 6.283 + age * ( seed - 0.5 ) * 0.9;
	float ca = cos( ang );
	float sa = sin( ang );
	vec2 off = mat2( ca, sa, -sa, ca ) * position.xy * ( 0.5 * size );

	vec4 mvPosition = viewMatrix * vec4( c, 1.0 );
	mvPosition.xy += off;
	gl_Position = projectionMatrix * mvPosition;
	vUv = position.xy * 0.5 + 0.5;

	// Coin en monde : axes droite et haut de la caméra.
	vec3 camR = vec3( viewMatrix[0][0], viewMatrix[1][0], viewMatrix[2][0] );
	vec3 camU = vec3( viewMatrix[0][1], viewMatrix[1][1], viewMatrix[2][1] );
	vec3 wp = c + camR * off.x + camU * off.y;
	vSoft = ( wp.y - aP.y ) / ( 0.25 + 0.3 * size );
	vec3 v = normalize( cameraPosition - wp );

	// Phares : cône large, plus long en pleins phares.
	vec3 hl = wp - uHeadlightPos;
	float hd = max( length( hl ), 1e-3 );
	vec3 hld = hl / hd;
	float cone = smoothstep( 0.72, 0.93, dot( hld, uHeadlightDir ) );
	float hr = mix( 45.0, 110.0, uHighBeam );
	float hatt = clamp( 1.0 - hd / hr, 0.0, 1.0 );
	hatt *= hatt / ( 1.0 + 0.04 * hd * hd );
	vec3 light = uHeadColor * cone * hatt * fxPhase( hld, v );

	// Feux arrière (et recul) : demi-espace arrière, décroissance rapide.
	vec3 tl = wp - uTailPos;
	float td = max( length( tl ), 1e-3 );
	vec3 tld = tl / td;
	float back = smoothstep( -0.3, 0.5, dot( tld, uTailDir ) );
	light += uTailColor * back / ( 1.0 + 0.35 * td * td ) * fxPhase( tld, v );

	// Rebond de la route éclairée et contre-jour autour de la caisse.
	vec3 cd = wp - uCarPos;
	light += uSpillColor * exp( -dot( cd, cd ) / 14.0 );
	light += uAmbient;
	vCol = aC.rgb * light;

	// Apparition rapide, extinction lente ; effacée près de la caméra (jamais un mur devant l'œil).
	float a = aS.w * smoothstep( 0.0, 0.15, age ) * pow( 1.0 - t, 1.5 );
	a *= smoothstep( 1.2, 4.0, -mvPosition.z );
	vAlpha = a;
	#include <fog_vertex>
}`;

const FRAG = /* glsl */ `
uniform sampler2D tPuff;
varying vec2 vUv;
varying vec3 vCol;
varying float vAlpha;
varying float vSoft;
#include <common>
#include <fog_pars_fragment>
void main() {
	float a = vAlpha * texture2D( tPuff, vUv ).r * smoothstep( 0.0, 1.0, vSoft );
	if ( a < 0.002 ) discard;
	gl_FragColor = vec4( vCol, a );
	#include <tonemapping_fragment>
	#include <colorspace_fragment>
	#include <fog_fragment>
}`;

/** Bouffée douce, 64², canal rouge : disque estompé, grumeleux (bruit de valeur à 3 octaves). */
export function puffTexture(size = 64): THREE.DataTexture {
	const data = new Uint8Array(size * size);
	const hash = (x: number, y: number) => {
		let h = (x * 374761393 + y * 668265263) | 0;
		h = Math.imul(h ^ (h >>> 13), 1274126177);
		return ((h ^ (h >>> 16)) >>> 0) / 4294967295;
	};
	const noise = (x: number, y: number) => {
		const xi = Math.floor(x);
		const yi = Math.floor(y);
		const fx = x - xi;
		const fy = y - yi;
		const sx = fx * fx * (3 - 2 * fx);
		const sy = fy * fy * (3 - 2 * fy);
		const a = hash(xi, yi);
		const b = hash(xi + 1, yi);
		const c = hash(xi, yi + 1);
		const d = hash(xi + 1, yi + 1);
		return a + (b - a) * sx + (c - a) * sy + (a - b - c + d) * sx * sy;
	};
	for (let j = 0; j < size; j++) {
		for (let i = 0; i < size; i++) {
			const x = ((i + 0.5) / size) * 2 - 1;
			const y = ((j + 0.5) / size) * 2 - 1;
			const r = Math.sqrt(x * x + y * y);
			const n = 0.5 * noise(i / 10, j / 10) + 0.3 * noise(i / 5 + 17, j / 5 + 3) + 0.2 * noise(i / 2.5 + 41, j / 2.5 + 9);
			const fall = Math.max(0, 1 - r);
			const v = fall * fall * (3 - 2 * fall) * (0.55 + 0.75 * n);
			data[j * size + i] = Math.round(Math.min(1, v) * 255);
		}
	}
	const tex = new THREE.DataTexture(data, size, size, THREE.RedFormat, THREE.UnsignedByteType);
	tex.name = 'fx.puff';
	tex.minFilter = THREE.LinearMipmapLinearFilter;
	tex.magFilter = THREE.LinearFilter;
	tex.generateMipmaps = true;
	tex.wrapS = THREE.ClampToEdgeWrapping;
	tex.wrapT = THREE.ClampToEdgeWrapping;
	tex.colorSpace = THREE.NoColorSpace;
	tex.needsUpdate = true;
	return tex;
}

/** Générateur pseudo-aléatoire déterministe (mulberry32) : pas d'allocation, testable. */
function rng(seed: number) {
	let s = seed >>> 0;
	return () => {
		s = (s + 0x6d2b79f5) | 0;
		let t = Math.imul(s ^ (s >>> 15), 1 | s);
		t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
		return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
	};
}

interface Range {
	start: number;
	count: number;
}

export interface Smoke {
	readonly mesh: THREE.Mesh;
	update(car: Car, now: number, dt: number): void;
	configure(p: Readonly<FxPreset>): void;
	clear(): void;
	dispose(): void;
	/** Pour les tests : bouffées émises depuis le dernier clear. */
	readonly emitted: number;
	readonly array: Float32Array;
}

/** Lumière simulée (linéaire, avant gains de réglage). */
const HEAD = new THREE.Color(0xffdcb4).multiplyScalar(2.2);
const TAIL = new THREE.Color(0xff1808);
const REVERSE = new THREE.Color(0xeef0ff);
// Valeurs linéaires réglées à l'œil, de nuit, en caméra de poursuite.
const SPILL = new THREE.Color().setRGB(0.35, 0.28, 0.2);
const AMBIENT = new THREE.Color().setRGB(0.06, 0.075, 0.12);

export function createSmoke(preset: Readonly<FxPreset>): Smoke {
	const array = new Float32Array(MAX_PARTICLES * SMOKE_STRIDE);
	const buffer = new THREE.InstancedInterleavedBuffer(array, SMOKE_STRIDE).setUsage(THREE.DynamicDrawUsage);
	const geometry = new THREE.InstancedBufferGeometry();
	geometry.setAttribute('position', new THREE.Float32BufferAttribute([-1, -1, 0, 1, -1, 0, -1, 1, 0, 1, 1, 0], 3));
	geometry.setIndex([0, 1, 2, 2, 1, 3]);
	geometry.setAttribute('aP', new THREE.InterleavedBufferAttribute(buffer, 4, 0));
	geometry.setAttribute('aV', new THREE.InterleavedBufferAttribute(buffer, 4, 4));
	geometry.setAttribute('aS', new THREE.InterleavedBufferAttribute(buffer, 4, 8));
	geometry.setAttribute('aC', new THREE.InterleavedBufferAttribute(buffer, 4, 12));

	const puff = puffTexture();
	const uniforms = {
		uTime: shared.uTime,
		uHeadlightPos: shared.uHeadlightPos,
		uHeadlightDir: shared.uHeadlightDir,
		uHighBeam: shared.uHighBeam,
		uWind: { value: new THREE.Vector3(0.25, 0, 0.12) },
		uHeadColor: { value: new THREE.Color() },
		uTailPos: { value: new THREE.Vector3() },
		uTailDir: { value: new THREE.Vector3(0, 0, 1) },
		uTailColor: { value: new THREE.Color() },
		uCarPos: { value: new THREE.Vector3() },
		uSpillColor: { value: new THREE.Color() },
		uAmbient: { value: new THREE.Color() },
		tPuff: { value: puff },
	};
	const material = new THREE.ShaderMaterial({
		name: 'fx.smoke',
		vertexShader: VERT,
		fragmentShader: FRAG,
		uniforms: THREE.UniformsUtils.merge([THREE.UniformsLib.fog]),
		fog: true,
		transparent: true,
		depthWrite: false,
	});
	Object.assign(material.uniforms, uniforms);

	const mesh = new THREE.Mesh(geometry, material);
	mesh.name = 'fx.smoke';
	mesh.frustumCulled = false;
	mesh.renderOrder = 1;

	const colors: Record<Surface, THREE.Color> = { asphalt: new THREE.Color(), gravel: new THREE.Color(), grass: new THREE.Color() };
	for (const s of Object.keys(colors) as Surface[]) colors[s].setHex(SMOKE_COLOR[s]);

	const random = rng(0x5eed);
	const prev = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()];
	const hasPrev = [false, false, false, false];
	const acc = [0, 0, 0, 0];
	const pos = new THREE.Vector3();
	const va = new THREE.Vector3();
	const vb = new THREE.Vector3();
	const rangeA: Range = { start: 0, count: 0 };
	const rangeB: Range = { start: 0, count: 0 };

	let cap = preset.smokeParticles;
	let rate = preset.smokeRate;
	let head = 0;
	let emitted = 0;
	let dirtyFirst = -1;
	let dirtyCount = 0;
	let brake = 0;
	let rev = 0;
	mesh.visible = cap > 0;
	geometry.instanceCount = cap;

	function emit(p: THREE.Vector3, vel: THREE.Vector3, surface: Surface, strength: number, birth: number, now: number): boolean {
		const slot = head % cap;
		const o = slot * SMOKE_STRIDE;
		// Bouffée encore bien visible dans cette case : on n'émet pas (budget plein, pas de clignotement).
		if (array[o + 11] > 0 && now - array[o + 3] < 0.85 * array[o + 7]) return false;
		const dust = surface !== 'asphalt';
		const r1 = random();
		const r2 = random();
		const r3 = random();
		const life = (SMOKE.vieMin + r1 * Math.max(0, SMOKE.vieMax - SMOKE.vieMin)) * (dust ? 0.8 : 1);
		const size = SMOKE.taille;
		array[o] = p.x + (r2 - 0.5) * 0.25;
		array[o + 1] = p.y;
		array[o + 2] = p.z + (r3 - 0.5) * 0.25;
		array[o + 3] = birth;
		array[o + 4] = vel.x * 0.12 + (random() - 0.5) * 1.0;
		array[o + 5] = 0.15 + random() * 0.35;
		array[o + 6] = vel.z * 0.12 + (random() - 0.5) * 1.0;
		array[o + 7] = life;
		array[o + 8] = (0.4 + 0.2 * random()) * size;
		array[o + 9] = (dust ? 1.5 + 0.6 * random() : 1.9 + 0.8 * random()) * size;
		array[o + 10] = random();
		array[o + 11] = SMOKE.opacite * (0.45 + 0.55 * strength) * (dust ? 1.25 : 1);
		const c = colors[surface];
		array[o + 12] = c.r;
		array[o + 13] = c.g;
		array[o + 14] = c.b;
		array[o + 15] = SMOKE.montee * (dust ? 0.35 : 1);
		if (dirtyFirst < 0) dirtyFirst = head;
		dirtyCount++;
		head++;
		emitted++;
		return true;
	}

	function pushRanges() {
		if (dirtyFirst < 0) return;
		const n = Math.min(dirtyCount, cap);
		const first = dirtyCount > cap ? head - cap : dirtyFirst;
		const a = first % cap;
		const inA = Math.min(n, cap - a);
		const upd = buffer.updateRanges as Range[];
		rangeA.start = a * SMOKE_STRIDE;
		rangeA.count = inA * SMOKE_STRIDE;
		upd.push(rangeA);
		if (n > inA) {
			rangeB.start = 0;
			rangeB.count = (n - inA) * SMOKE_STRIDE;
			upd.push(rangeB);
		}
		buffer.version++;
		dirtyFirst = -1;
		dirtyCount = 0;
	}

	function lights(car: Car, dt: number) {
		const s = car.state;
		const k = 1 - Math.exp(-20 * dt);
		brake += ((s.braking ? 1 : 0) - brake) * k;
		rev += ((s.reversing ? 1 : 0) - rev) * k;
		car.anchors.taillightL.getWorldPosition(va);
		car.anchors.taillightR.getWorldPosition(vb);
		uniforms.uTailPos.value.addVectors(va, vb).multiplyScalar(0.5);
		uniforms.uTailDir.value.copy(s.forward).negate();
		const red = (1.6 + 2.4 * brake) * SMOKE.feux;
		const white = 2 * rev * SMOKE.feux;
		const tc = uniforms.uTailColor.value.copy(TAIL).multiplyScalar(red);
		tc.r += REVERSE.r * white;
		tc.g += REVERSE.g * white;
		tc.b += REVERSE.b * white;
		uniforms.uHeadColor.value.copy(HEAD).multiplyScalar(SMOKE.phares);
		uniforms.uSpillColor.value.copy(SPILL).multiplyScalar(SMOKE.ambiance * (1 + shared.uHighBeam.value * 0.5));
		uniforms.uAmbient.value.copy(AMBIENT).multiplyScalar(SMOKE.ambiance);
		uniforms.uCarPos.value.copy(s.position);
	}

	return {
		mesh,
		get emitted() {
			return emitted;
		},
		array,
		update(car, now, dt) {
			if (cap <= 0) return;
			lights(car, dt);
			const s = car.state;
			const thr = SMOKE.seuil;
			const perSec = SMOKE.densite * rate;
			for (let i = 0; i < 4; i++) {
				const w = s.wheels[i];
				if (!hasPrev[i] || prev[i].distanceToSquared(w.contact) > 25) {
					prev[i].copy(w.contact);
					hasPrev[i] = true;
				}
				const strength = w.grounded && w.slip > thr ? (w.slip - thr) / Math.max(1e-3, 1 - thr) : 0;
				if (strength <= 0) {
					acc[i] = 0;
					prev[i].copy(w.contact);
					continue;
				}
				acc[i] = Math.min(acc[i] + perSec * strength * dt, MAX_PER_FRAME);
				const n = Math.floor(acc[i]);
				acc[i] -= n;
				for (let k = 0; k < n; k++) {
					// Réparties entre la position et l'instant de la frame précédente et ceux-ci.
					const f = (k + random()) / n;
					pos.lerpVectors(prev[i], w.contact, f);
					if (!emit(pos, s.velocity, w.surface, strength, now - dt * (1 - f), now)) break;
				}
				prev[i].copy(w.contact);
			}
			pushRanges();
		},
		configure(p) {
			rate = p.smokeRate;
			if (p.smokeParticles !== cap) {
				cap = p.smokeParticles;
				geometry.instanceCount = cap;
				mesh.visible = cap > 0;
				this.clear();
			}
		},
		clear() {
			array.fill(0);
			(buffer.updateRanges as Range[]).length = 0;
			buffer.needsUpdate = true;
			head = 0;
			emitted = 0;
			dirtyFirst = -1;
			dirtyCount = 0;
			acc.fill(0);
			hasPrev.fill(false);
		},
		dispose() {
			mesh.removeFromParent();
			geometry.dispose();
			material.dispose();
			puff.dispose();
		},
	};
}
