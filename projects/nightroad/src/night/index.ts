// Zone « nuit » : tout l'éclairage et le rendu. Seule zone qui crée des THREE.Light.
// Réglages artistiques dans tune.ts, préréglages de qualité dans quality.ts.
import * as THREE from 'three';
import { shared } from '../core/shared';
import type { CreateNight, Night, Quality } from '../core/types';
import { createCarLights } from './carLights';
import { createPost, supportsHdrTargets } from './post';
import { effectivePixelRatio, PRESETS } from './quality';
import { createSky } from './sky';
import { MOON_DIR, TUNE } from './tune';

export const createNight: CreateNight = ({ renderer, scene, camera, car, quality }) => {
	renderer.outputColorSpace = THREE.SRGBColorSpace;
	renderer.toneMapping = THREE.ACESFilmicToneMapping;
	renderer.toneMappingExposure = TUNE.exposure;
	renderer.shadowMap.type = THREE.PCFShadowMap;
	renderer.shadowMap.enabled = false;
	renderer.autoClear = false;
	// Plusieurs passes par frame : on remet les compteurs à zéro nous-mêmes, au début de render().
	renderer.info.autoReset = false;

	const fogColor = new THREE.Color(TUNE.fog);
	const fog = new THREE.FogExp2(fogColor.getHex(), PRESETS[quality].fogDensity);
	fog.color = fogColor;
	const background = new THREE.Color(TUNE.fog);
	scene.fog = fog;
	scene.background = background;
	renderer.setClearColor(background, 1);

	const sky = createSky(fogColor);
	scene.add(sky.mesh);

	// Lune froide et faible, hémisphère très bas : on devine le relief et la lisière.
	const moon = new THREE.DirectionalLight(TUNE.moonLight, TUNE.moonIntensity);
	moon.name = 'night.moon';
	moon.position.set(...MOON_DIR);
	const hemi = new THREE.HemisphereLight(TUNE.hemiSky, TUNE.hemiGround, TUNE.hemiIntensity);
	hemi.name = 'night.hemi';
	scene.add(moon, hemi);

	const carLights = createCarLights(renderer, scene, car);
	const hdr = supportsHdrTargets(renderer);
	const post = hdr ? createPost(renderer) : null;
	if (!hdr) console.warn('[nightroad] pas de rendu flottant : post-traitement désactivé');

	let q: Quality = quality;
	let usePost = false;
	let cssW = 1;
	let cssH = 1;
	let dpr = 1;
	const size = new THREE.Vector2();

	const postSettings = () => {
		const p = PRESETS[q];
		return {
			msaa: p.msaa,
			bloomMips: p.bloomMips,
			grain: p.grain,
			bloomStrength: TUNE.bloomStrength,
			bloomThreshold: TUNE.bloomThreshold,
			bloomKnee: TUNE.bloomKnee,
			vignette: TUNE.vignette,
		};
	};

	function applySize() {
		renderer.setPixelRatio(effectivePixelRatio(q, dpr));
		renderer.setSize(cssW, cssH);
		renderer.getDrawingBufferSize(size);
		post?.setSize(size.x, size.y);
	}

	function applyQuality(next: Quality) {
		q = next;
		const p = PRESETS[q];
		usePost = p.post && post !== null;
		fog.density = p.fogDensity;
		// Ombres : changent les programmes de tous les matériaux éclairés, donc seulement ici.
		renderer.shadowMap.enabled = p.shadows;
		carLights.setShadows(p.shadows, p.shadowMapSize);
		// En rendu direct (8 bits), le ciel se trame lui-même ; sinon c'est le composite.
		sky.configure(p.skyDetail, !usePost);
		post?.configure(postSettings());
		if (!usePost) post?.release();
		applySize();
	}
	applyQuality(q);

	const night: Night & { tune?: typeof TUNE } = {
		update(dt) {
			sky.update(camera);
			carLights.update(dt);
			if (import.meta.env.DEV) {
				renderer.toneMappingExposure = TUNE.exposure;
				moon.color.setHex(TUNE.moonLight);
				moon.intensity = TUNE.moonIntensity;
				hemi.color.setHex(TUNE.hemiSky);
				hemi.groundColor.setHex(TUNE.hemiGround);
				hemi.intensity = TUNE.hemiIntensity;
				fogColor.setHex(TUNE.fog);
				background.setHex(TUNE.fog);
				post?.tweak(postSettings());
			}
		},
		render() {
			renderer.info.reset();
			if (usePost && post) {
				post.render(scene, camera, shared.uTime.value);
			} else {
				renderer.setRenderTarget(null);
				renderer.clear();
				renderer.render(scene, camera);
			}
		},
		resize(width, height, pixelRatio) {
			cssW = Math.max(1, width);
			cssH = Math.max(1, height);
			dpr = pixelRatio;
			applySize();
		},
		setQuality(next) {
			if (next !== q) applyQuality(next);
		},
		dispose() {
			carLights.dispose();
			scene.remove(moon, hemi);
			moon.dispose();
			hemi.dispose();
			sky.dispose();
			post?.dispose();
			if (scene.fog === fog) scene.fog = null;
			if (scene.background === background) scene.background = null;
			renderer.shadowMap.enabled = false;
			renderer.autoClear = true;
			renderer.info.autoReset = true;
		},
	};
	if (import.meta.env.DEV) night.tune = TUNE;
	return night;
};
