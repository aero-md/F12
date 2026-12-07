// Post-traitement de la nuit : rendu HDR hors écran (MSAA), bloom en chaîne de mips
// (sous-échantillonnage 13 taps puis remontée en tente, façon « physically based bloom »),
// et un composite unique vers l'écran : bloom, vignette, tone mapping, sRGB, grain et tramage.
import * as THREE from 'three';
import { bloomSizes } from './quality';

const VERT = /* glsl */ `
varying vec2 vUv;
void main() {
	vUv = uv;
	gl_Position = vec4(position.xy, 0.0, 1.0);
}
`;

const DOWN = /* glsl */ `
uniform sampler2D tSrc;
uniform vec2 uTexel;
uniform float uThreshold;
uniform float uKnee;
varying vec2 vUv;
vec3 tap(vec2 o) { return texture2D(tSrc, vUv + o * uTexel).rgb; }
void main() {
	vec3 a = tap(vec2(-2.0, 2.0));
	vec3 b = tap(vec2(0.0, 2.0));
	vec3 c = tap(vec2(2.0, 2.0));
	vec3 d = tap(vec2(-2.0, 0.0));
	vec3 e = tap(vec2(0.0, 0.0));
	vec3 f = tap(vec2(2.0, 0.0));
	vec3 g = tap(vec2(-2.0, -2.0));
	vec3 h = tap(vec2(0.0, -2.0));
	vec3 i = tap(vec2(2.0, -2.0));
	vec3 j = tap(vec2(-1.0, 1.0));
	vec3 k = tap(vec2(1.0, 1.0));
	vec3 l = tap(vec2(-1.0, -1.0));
	vec3 m = tap(vec2(1.0, -1.0));
	vec3 col = e * 0.125 + (a + c + g + i) * 0.03125 + (b + d + f + h) * 0.0625 + (j + k + l + m) * 0.125;
	#ifdef PREFILTER
	// Plafond : un panneau plein phare à 10 m ne doit pas noyer l'écran de halo.
	col = min(col, vec3(24.0));
	float br = max(col.r, max(col.g, col.b));
	float rq = clamp(br - uThreshold + uKnee, 0.0, 2.0 * uKnee);
	rq = rq * rq / (4.0 * uKnee + 1e-4);
	col *= max(rq, br - uThreshold) / max(br, 1e-4);
	#endif
	gl_FragColor = vec4(col, 1.0);
}
`;

const UP = /* glsl */ `
uniform sampler2D tSrc;
uniform vec2 uTexel;
varying vec2 vUv;
vec3 tap(vec2 o) { return texture2D(tSrc, vUv + o * uTexel).rgb; }
void main() {
	vec3 s = tap(vec2(-1.0, 1.0)) + tap(vec2(1.0, 1.0)) + tap(vec2(-1.0, -1.0)) + tap(vec2(1.0, -1.0));
	s += 2.0 * (tap(vec2(0.0, 1.0)) + tap(vec2(0.0, -1.0)) + tap(vec2(-1.0, 0.0)) + tap(vec2(1.0, 0.0)));
	s += 4.0 * tap(vec2(0.0));
	gl_FragColor = vec4(s * (1.0 / 16.0), 1.0);
}
`;

const COMPOSITE = /* glsl */ `
uniform sampler2D tScene;
uniform sampler2D tBloom;
uniform float uBloom;
uniform float uVignette;
uniform float uGrain;
uniform float uTime;
varying vec2 vUv;
float hash12(vec2 p) {
	vec3 p3 = fract(vec3(p.xyx) * 0.1031);
	p3 += dot(p3, p3.yzx + 33.33);
	return fract((p3.x + p3.y) * p3.z);
}
void main() {
	vec3 col = texture2D(tScene, vUv).rgb;
	#ifdef USE_BLOOM
	col += texture2D(tBloom, vUv).rgb * uBloom;
	#endif
	vec2 v = vUv * (1.0 - vUv);
	col *= mix(1.0, pow(clamp(16.0 * v.x * v.y, 0.0, 1.0), 0.28), uVignette);
	gl_FragColor = vec4(col, 1.0);
	#include <tonemapping_fragment>
	#include <colorspace_fragment>
	// Grain léger (surtout dans les ombres) et tramage triangulaire contre les bandes du ciel.
	vec2 seed = gl_FragCoord.xy + fract(uTime * 7.31) * vec2(113.7, 271.3);
	float n1 = hash12(seed);
	float n2 = hash12(seed + 19.19);
	float luma = dot(gl_FragColor.rgb, vec3(0.2126, 0.7152, 0.0722));
	gl_FragColor.rgb += (n1 - 0.5) * uGrain * (1.0 - luma) + (n1 + n2 - 1.0) / 255.0;
}
`;

export interface PostSettings {
	msaa: number;
	bloomMips: number;
	grain: number;
	bloomStrength: number;
	bloomThreshold: number;
	bloomKnee: number;
	vignette: number;
}

export interface Post {
	/** Taille du tampon de dessin, en pixels réels. */
	setSize(width: number, height: number): void;
	configure(s: Readonly<PostSettings>): void;
	/** Réglages qui ne recompilent rien (force du bloom, vignette…), appelables à chaque frame. */
	tweak(s: Readonly<PostSettings>): void;
	render(scene: THREE.Scene, camera: THREE.Camera, time: number): void;
	/** Rend la mémoire GPU des cibles (passage en rendu direct) ; recréées au prochain render(). */
	release(): void;
	dispose(): void;
}

/** Vrai si le contexte sait dessiner dans une texture flottante 16 bits. */
export function supportsHdrTargets(renderer: THREE.WebGLRenderer): boolean {
	return renderer.extensions.has('EXT_color_buffer_float') || renderer.extensions.has('EXT_color_buffer_half_float');
}

function makeTarget(w: number, h: number, samples: number, depth: boolean) {
	const rt = new THREE.WebGLRenderTarget(w, h, {
		type: THREE.HalfFloatType,
		format: THREE.RGBAFormat,
		minFilter: THREE.LinearFilter,
		magFilter: THREE.LinearFilter,
		generateMipmaps: false,
		depthBuffer: depth,
		stencilBuffer: false,
		samples,
	});
	rt.texture.name = 'night.post';
	return rt;
}

export function createPost(renderer: THREE.WebGLRenderer): Post {
	const geometry = new THREE.BufferGeometry();
	geometry.setAttribute('position', new THREE.Float32BufferAttribute([-1, -1, 0, 3, -1, 0, -1, 3, 0], 3));
	geometry.setAttribute('uv', new THREE.Float32BufferAttribute([0, 0, 2, 0, 0, 2], 2));
	const quad = new THREE.Mesh<THREE.BufferGeometry, THREE.Material>(geometry);
	quad.material.dispose(); // matériau par défaut, remplacé à chaque passe
	quad.frustumCulled = false;
	const quadCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);

	const common = { vertexShader: VERT, depthTest: false, depthWrite: false, toneMapped: false };
	const prefilter = new THREE.ShaderMaterial({
		...common,
		name: 'night.bloom.prefilter',
		fragmentShader: DOWN,
		defines: { PREFILTER: 1 },
		uniforms: { tSrc: { value: null }, uTexel: { value: new THREE.Vector2() }, uThreshold: { value: 1 }, uKnee: { value: 0.5 } },
	});
	const down = new THREE.ShaderMaterial({
		...common,
		name: 'night.bloom.down',
		fragmentShader: DOWN,
		uniforms: { tSrc: { value: null }, uTexel: { value: new THREE.Vector2() }, uThreshold: { value: 1 }, uKnee: { value: 0.5 } },
	});
	const up = new THREE.ShaderMaterial({
		...common,
		name: 'night.bloom.up',
		fragmentShader: UP,
		uniforms: { tSrc: { value: null }, uTexel: { value: new THREE.Vector2() } },
		blending: THREE.CustomBlending,
		blendEquation: THREE.AddEquation,
		blendSrc: THREE.OneFactor,
		blendDst: THREE.OneFactor,
	});
	const composite = new THREE.ShaderMaterial({
		vertexShader: VERT,
		fragmentShader: COMPOSITE,
		name: 'night.composite',
		depthTest: false,
		depthWrite: false,
		toneMapped: true,
		defines: { USE_BLOOM: 1 },
		uniforms: {
			tScene: { value: null },
			tBloom: { value: null },
			uBloom: { value: 0 },
			uVignette: { value: 0 },
			uGrain: { value: 0 },
			uTime: { value: 0 },
		},
	});

	let width = 1;
	let height = 1;
	let msaa = -1;
	let mipCount = 0;
	let sceneRT = makeTarget(1, 1, 0, true);
	let mips: THREE.WebGLRenderTarget[] = [];

	function rebuildScene() {
		sceneRT.dispose();
		sceneRT = makeTarget(width, height, msaa, true);
	}
	function rebuildMips() {
		for (const m of mips) m.dispose();
		mips = bloomSizes(width, height, mipCount).map(([w, h]) => makeTarget(w, h, 0, false));
	}

	function pass(material: THREE.ShaderMaterial, src: THREE.Texture, srcW: number, srcH: number, dst: THREE.WebGLRenderTarget) {
		material.uniforms.tSrc.value = src;
		(material.uniforms.uTexel.value as THREE.Vector2).set(1 / srcW, 1 / srcH);
		quad.material = material;
		renderer.setRenderTarget(dst);
		renderer.render(quad, quadCam);
	}

	const post: Post = {
		setSize(w, h) {
			w = Math.max(1, Math.floor(w));
			h = Math.max(1, Math.floor(h));
			if (w === width && h === height) return;
			width = w;
			height = h;
			sceneRT.setSize(w, h);
			rebuildMips();
		},
		configure(s) {
			if (s.msaa !== msaa) {
				msaa = s.msaa;
				rebuildScene();
			}
			if (s.bloomMips !== mipCount) {
				mipCount = s.bloomMips;
				rebuildMips();
			}
			const wantBloom = mipCount > 0;
			if ((composite.defines.USE_BLOOM !== undefined) !== wantBloom) {
				if (wantBloom) composite.defines.USE_BLOOM = 1;
				else delete composite.defines.USE_BLOOM;
				composite.needsUpdate = true;
			}
			post.tweak(s);
		},
		tweak(s) {
			prefilter.uniforms.uThreshold.value = s.bloomThreshold;
			prefilter.uniforms.uKnee.value = Math.max(1e-3, s.bloomKnee);
			composite.uniforms.uBloom.value = mipCount > 0 ? s.bloomStrength / mipCount : 0;
			composite.uniforms.uVignette.value = s.vignette;
			composite.uniforms.uGrain.value = s.grain;
		},
		render(scene, camera, time) {
			renderer.setRenderTarget(sceneRT);
			renderer.clear();
			renderer.render(scene, camera);

			if (mips.length > 0) {
				pass(prefilter, sceneRT.texture, width, height, mips[0]);
				for (let i = 1; i < mips.length; i++) {
					pass(down, mips[i - 1].texture, mips[i - 1].width, mips[i - 1].height, mips[i]);
				}
				for (let i = mips.length - 2; i >= 0; i--) {
					pass(up, mips[i + 1].texture, mips[i + 1].width, mips[i + 1].height, mips[i]);
				}
				composite.uniforms.tBloom.value = mips[0].texture;
			}

			composite.uniforms.tScene.value = sceneRT.texture;
			composite.uniforms.uTime.value = time;
			quad.material = composite;
			renderer.setRenderTarget(null);
			renderer.render(quad, quadCam);
		},
		release() {
			sceneRT.dispose();
			for (const m of mips) m.dispose();
		},
		dispose() {
			sceneRT.dispose();
			for (const m of mips) m.dispose();
			mips = [];
			geometry.dispose();
			prefilter.dispose();
			down.dispose();
			up.dispose();
			composite.dispose();
		},
	};
	return post;
}
