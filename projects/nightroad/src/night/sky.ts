// Ciel de nuit : dôme centré sur la caméra, entièrement procédural (dégradé, étoiles qui scintillent,
// Voie lactée, lune et son halo, crêtes lointaines en silhouette). Dessiné en dernier parmi les
// opaques, au plan lointain : le test de profondeur élimine tout ce que le terrain cache.
import * as THREE from 'three';
import { shared } from '../core/shared';
import { MILKY_NORMAL, MOON_DIR, TUNE } from './tune';

const VERT = /* glsl */ `
varying vec3 vDir;
void main() {
	vDir = position;
	vec4 p = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
	gl_Position = p.xyww;
}
`;

const FRAG = /* glsl */ `
uniform float uTime;
uniform vec3 uMoonDir;
uniform vec3 uMilkyNormal;
uniform vec3 uZenith;
uniform vec3 uHorizon;
uniform vec3 uFog;
uniform vec3 uFarRidge;
uniform vec3 uMoonColor;
uniform vec3 uGlow;
uniform float uMilky;
uniform float uStars;
varying vec3 vDir;

#include <common>
#include <dithering_pars_fragment>

float hash13(vec3 p3) {
	p3 = fract(p3 * 0.1031);
	p3 += dot(p3, p3.zyx + 31.32);
	return fract((p3.x + p3.y) * p3.z);
}
vec3 hash33(vec3 p3) {
	p3 = fract(p3 * vec3(0.1031, 0.1030, 0.0973));
	p3 += dot(p3, p3.yxz + 33.33);
	return fract((p3.xxy + p3.yxx) * p3.zyx);
}
float vnoise(vec3 p) {
	vec3 i = floor(p);
	vec3 f = fract(p);
	f = f * f * (3.0 - 2.0 * f);
	return mix(
		mix(mix(hash13(i), hash13(i + vec3(1, 0, 0)), f.x), mix(hash13(i + vec3(0, 1, 0)), hash13(i + vec3(1, 1, 0)), f.x), f.y),
		mix(mix(hash13(i + vec3(0, 0, 1)), hash13(i + vec3(1, 0, 1)), f.x), mix(hash13(i + vec3(0, 1, 1)), hash13(i + vec3(1, 1, 1)), f.x), f.y),
		f.z);
}
float fbm(vec3 p) {
	float a = 0.5;
	float s = 0.0;
	for (int i = 0; i < FBM_OCTAVES; i++) {
		s += a * vnoise(p);
		p = p * 2.03 + 17.1;
		a *= 0.5;
	}
	return s;
}

// Étoiles : une étoile au plus par cellule d'une grille posée sur les faces d'un cube
// (coordonnées en atan pour des cellules d'aire à peu près égale). Taille fixée en pixels.
vec3 starLayer(vec3 d, float cells, float density, float px, float seed, float twinkle) {
	vec3 a = abs(d);
	vec2 uv;
	float face;
	if (a.x >= a.y && a.x >= a.z) { uv = d.yz / a.x; face = d.x > 0.0 ? 0.0 : 1.0; }
	else if (a.y >= a.z) { uv = d.xz / a.y; face = d.y > 0.0 ? 2.0 : 3.0; }
	else { uv = d.xy / a.z; face = d.z > 0.0 ? 4.0 : 5.0; }
	vec2 g = (atan(uv) * (4.0 / PI) * 0.5 + 0.5) * cells;
	vec2 cell = floor(g);
	vec3 h = hash33(vec3(cell, face * 7.0 + seed));
	if (h.z > density) return vec3(0.0);
	vec2 suv = tan(((cell + 0.25 + 0.5 * h.xy) / cells * 2.0 - 1.0) * (PI / 4.0));
	vec3 sd;
	if (face < 0.5) sd = vec3(1.0, suv);
	else if (face < 1.5) sd = vec3(-1.0, suv);
	else if (face < 2.5) sd = vec3(suv.x, 1.0, suv.y);
	else if (face < 3.5) sd = vec3(suv.x, -1.0, suv.y);
	else if (face < 4.5) sd = vec3(suv, 1.0);
	else sd = vec3(suv, -1.0);
	vec3 diff = d - normalize(sd);
	float m = hash13(vec3(cell.yx, face + seed * 3.0 + 1.7));
	float b = 0.02 + 0.08 * m * m + 2.6 * pow(m, 16.0);
	float tw = 1.0 + twinkle * (0.35 + 0.65 * m) * sin(uTime * (1.3 + 4.5 * h.x) + h.y * 43.0);
	vec3 tint = mix(vec3(0.70, 0.80, 1.0), vec3(1.0, 0.86, 0.70), h.y * h.y);
	float r = px * 0.9;
	return tint * (b * tw * exp(-dot(diff, diff) / (r * r)));
}

// Ligne de crête (0..1) selon l'azimut. Fréquences entières : continue en ±PI.
float ridgeLine(float az, float seed) {
	float h = 0.55 * (0.5 + 0.5 * sin(az * 2.0 + seed));
	h += 0.30 * (0.5 + 0.5 * sin(az * 5.0 + seed * 1.7));
	h += 0.22 * (1.0 - abs(sin(az * 11.0 + seed * 2.9)));
	h += 0.12 * (1.0 - abs(sin(az * 23.0 + seed * 4.1)));
	h += 0.06 * (1.0 - abs(sin(az * 47.0 + seed * 5.3)));
	h += 0.03 * sin(az * 97.0 + seed * 7.0);
	return h / 1.28;
}

void main() {
	vec3 d = normalize(vDir);
	float px = max(length(fwidth(d)), 1e-5);
	float el = asin(clamp(d.y, -1.0, 1.0));
	float e = max(el, 0.0);

	vec3 col = mix(uHorizon, uZenith, 1.0 - exp(-e * 3.2));

	// Lune : aura serrée, halo large, et lueur diffuse du côté lunaire.
	float ma = acos(clamp(dot(d, uMoonDir), -1.0, 1.0));
	col += uGlow * (0.05 * exp(-ma / 0.028) + 0.012 * exp(-ma / 0.16) + 0.004 * exp(-ma / 0.7));
	// Halo de 22°, à peine visible.
	col += uGlow * 0.0018 * exp(-pow((ma - 0.384) / 0.02, 2.0));

	// Voie lactée : bande de bruit le long d'un grand cercle, avec des bandes sombres.
	float band = dot(d, uMilkyNormal);
	float mw = exp(-band * band / 0.02);
	float milky = 0.0;
	if (mw > 0.01) {
		float n = fbm(d * 4.0);
		#if SKY_DETAIL > 0
		float lanes = smoothstep(0.4, 0.75, fbm(d * 9.0 + 5.0)) * exp(-band * band / 0.004);
		#else
		float lanes = 0.0;
		#endif
		milky = mw * max(0.0, 0.15 + 1.1 * n - 0.4) * (1.0 - 0.7 * lanes);
	}
	col += vec3(0.017, 0.019, 0.026) * milky * uMilky;

	// Étoiles, plus nombreuses dans la bande, éteintes près de l'horizon, plus agitées en bas.
	float fade = smoothstep(0.0, 0.14, e) * uStars;
	float twinkle = mix(0.65, 0.18, smoothstep(0.0, 0.7, e));
	vec3 stars = starLayer(d, 44.0, 0.32, px, 7.0, twinkle);
	#if SKY_DETAIL > 0
	// Poussière d'étoiles faibles, surtout dans la Voie lactée.
	stars += starLayer(d, 130.0, 0.06 + 0.5 * mw * milky, px, 0.0, twinkle) * 0.4;
	#endif
	// Les étoiles s'effacent dans l'aura de la lune.
	col += stars * fade * smoothstep(0.02, 0.25, ma);

	// Disque lunaire, gibbeux, avec ses mers.
	const float R = 0.0105;
	if (ma < R * 1.6) {
		vec3 t1 = normalize(cross(uMoonDir, vec3(0.0, 1.0, 0.0)));
		vec3 t2 = cross(t1, uMoonDir);
		vec2 q = vec2(dot(d, t1), dot(d, t2)) / R;
		float z = sqrt(max(1.0 - dot(q, q), 0.0));
		vec3 nrm = vec3(q, z);
		float lit = smoothstep(-0.1, 0.12, dot(nrm, normalize(vec3(-0.55, 0.25, 0.8))));
		float maria = vnoise(vec3(q * 2.3, 1.7)) * 0.65 + vnoise(vec3(q * 5.1, 4.2)) * 0.35;
		float alb = mix(1.0, 0.52, smoothstep(0.42, 0.7, maria));
		vec3 moon = uMoonColor * (alb * (0.55 + 0.45 * z) * lit + 0.01);
		col = mix(col, moon, smoothstep(R + px, R - px, ma));
	}

	// Crêtes lointaines : deux plans de silhouettes. Le plus proche prend la couleur du brouillard,
	// comme le vrai terrain fondu au loin ; le plus lointain est un peu plus clair.
	float az = atan(d.z, d.x);
	float hFar = 0.008 + 0.075 * pow(ridgeLine(az, 1.3), 2.0);
	float hNear = 0.004 + 0.042 * pow(ridgeLine(az + 0.7, 4.7), 1.6);
	col = mix(col, uFarRidge, smoothstep(-px, px, hFar - el));
	col = mix(col, uFog, smoothstep(-px, px, hNear - el));

	gl_FragColor = vec4(col, 1.0);
	#include <tonemapping_fragment>
	#include <colorspace_fragment>
	#include <dithering_fragment>
}
`;

export interface Sky {
	readonly mesh: THREE.Mesh;
	/** Suit la caméra et reprend les couleurs du réglage. */
	update(camera: THREE.Camera): void;
	/** detail 0/1 et dithering (utile seulement en rendu direct 8 bits) : recompile une fois. */
	configure(detail: 0 | 1, dithering: boolean): void;
	dispose(): void;
}

export function createSky(fogColor: THREE.Color): Sky {
	const uniforms = {
		uTime: shared.uTime,
		uMoonDir: { value: new THREE.Vector3(...MOON_DIR) },
		uMilkyNormal: { value: new THREE.Vector3(...MILKY_NORMAL) },
		uZenith: { value: new THREE.Color() },
		uHorizon: { value: new THREE.Color() },
		uFog: { value: fogColor },
		uFarRidge: { value: new THREE.Color() },
		uMoonColor: { value: new THREE.Color() },
		uGlow: { value: new THREE.Color() },
		uMilky: { value: 1 },
		uStars: { value: 1 },
	};
	const material = new THREE.ShaderMaterial({
		name: 'night.sky',
		uniforms,
		vertexShader: VERT,
		fragmentShader: FRAG,
		defines: { SKY_DETAIL: 1, FBM_OCTAVES: 4 },
		side: THREE.BackSide,
		depthWrite: false,
		fog: false,
	});
	const geometry = new THREE.SphereGeometry(10, 32, 16);
	const mesh = new THREE.Mesh(geometry, material);
	mesh.name = 'night.sky';
	mesh.frustumCulled = false;
	// Dernier des opaques : le terrain et la route sont déjà là, le ciel ne remplit que les trous.
	mesh.renderOrder = 1e6;
	mesh.matrixAutoUpdate = true;

	const tmp = new THREE.Color();
	function syncColors() {
		uniforms.uZenith.value.setHex(TUNE.zenith);
		uniforms.uHorizon.value.setHex(TUNE.horizon);
		uniforms.uFarRidge.value.copy(fogColor).lerp(tmp.setHex(TUNE.horizon), TUNE.farRidgeMix);
		uniforms.uMoonColor.value.setHex(TUNE.moonColor).multiplyScalar(TUNE.moonDisc);
		uniforms.uGlow.value.setHex(TUNE.moonGlow);
		uniforms.uMilky.value = TUNE.milkyWay;
		uniforms.uStars.value = TUNE.stars;
	}
	syncColors();

	return {
		mesh,
		update(camera) {
			mesh.position.copy(camera.position);
			if (import.meta.env.DEV) syncColors();
		},
		configure(detail, dithering) {
			const octaves = detail > 0 ? 4 : 2;
			if (material.defines.SKY_DETAIL !== detail || material.defines.FBM_OCTAVES !== octaves || material.dithering !== dithering) {
				material.defines.SKY_DETAIL = detail;
				material.defines.FBM_OCTAVES = octaves;
				material.dithering = dithering;
				material.needsUpdate = true;
			}
		},
		dispose() {
			mesh.removeFromParent();
			geometry.dispose();
			material.dispose();
		},
	};
}
