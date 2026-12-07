// Lumières de la voiture : deux phares (SpotLight + texture de faisceau), une lueur arrière rouge
// (feux, stop, recul) et un contre-jour froid visé sur la caisse.
// Le nombre de lumières ne change jamais. Codes/pleins phares : intensité, portée et texture de
// faisceau (uniforms), rien qui recompile. castShadow ne bouge qu'au changement de qualité.
import * as THREE from 'three';
import type { Car } from '../core/types';
import { damp } from '../core/util';
import { highBeam, lowBeam, sampleBeam, type BeamFn } from './beam';
import { TUNE } from './tune';

const BEAM_W = 256;
const BEAM_H = 512;

function beamTexture(fn: BeamFn, angle: number, name: string): THREE.DataTexture {
	const samples = sampleBeam(fn, angle, BEAM_W, BEAM_H);
	const data = new Uint16Array(BEAM_W * BEAM_H * 4);
	const one = THREE.DataUtils.toHalfFloat(1);
	for (let i = 0; i < samples.length; i++) {
		const h = THREE.DataUtils.toHalfFloat(samples[i]);
		data[i * 4] = h;
		data[i * 4 + 1] = h;
		data[i * 4 + 2] = h;
		data[i * 4 + 3] = one;
	}
	const tex = new THREE.DataTexture(data, BEAM_W, BEAM_H, THREE.RGBAFormat, THREE.HalfFloatType);
	tex.name = name;
	tex.minFilter = THREE.LinearFilter;
	tex.magFilter = THREE.LinearFilter;
	tex.wrapS = THREE.ClampToEdgeWrapping;
	tex.wrapT = THREE.ClampToEdgeWrapping;
	tex.generateMipmaps = false;
	tex.colorSpace = THREE.NoColorSpace;
	tex.needsUpdate = true;
	return tex;
}

export interface CarLights {
	readonly lights: readonly THREE.Light[];
	update(dt: number): void;
	/** Au changement de qualité seulement : recompile les matériaux éclairés une fois. */
	setShadows(on: boolean, mapSize: number): void;
	dispose(): void;
}

export function createCarLights(renderer: THREE.WebGLRenderer, scene: THREE.Scene, car: Car): CarLights {
	const angle = TUNE.beamAngle;
	const lowTex = beamTexture(lowBeam, angle, 'night.beam.low');
	const highTex = beamTexture(highBeam(TUNE.lowCd / TUNE.highCd), angle, 'night.beam.high');
	// Envoi au GPU tout de suite : pas d'à-coup au premier appel de phares.
	renderer.initTexture(lowTex);
	renderer.initTexture(highTex);

	const color = new THREE.Color(TUNE.headlight);
	const heads = [car.anchors.headlightL, car.anchors.headlightR].map((anchor, i) => {
		const spot = new THREE.SpotLight(color, 0, TUNE.lowDistance, angle, TUNE.penumbra, 2);
		spot.name = `night.headlight.${i ? 'R' : 'L'}`;
		spot.map = lowTex;
		spot.castShadow = false;
		spot.shadow.camera.near = 0.35;
		spot.shadow.bias = -0.0004;
		spot.shadow.normalBias = 0.04;
		spot.shadow.radius = 2;
		spot.target.name = `${spot.name}.target`;
		scene.add(spot, spot.target);
		return { spot, anchor };
	});

	// Lueur des feux sur la route : un spot sans texture tourné vers l'arrière et le bas. Son cône
	// n'attrape pas la caisse (pas de reflet parasite sur la lunette ni de poupe rougie).
	const tail = new THREE.SpotLight(TUNE.tail, 0, 12, 1.05, 0.85, 2);
	tail.name = 'night.taillight';
	tail.target.name = 'night.taillight.target';
	// Contre-jour : spot serré visé sur la caisse depuis l'arrière et le haut. Un point lumineux
	// allumait aussi le marquage et les glissières autour de la voiture.
	const fill = new THREE.SpotLight(TUNE.fill, 0, 14, TUNE.fillAngle, 0.9, 2);
	fill.name = 'night.fill';
	fill.target.name = 'night.fill.target';
	scene.add(tail, tail.target, fill, fill.target);

	const tailColor = new THREE.Color();
	const reverseColor = new THREE.Color();
	const va = new THREE.Vector3();
	const vb = new THREE.Vector3();
	const back = new THREE.Vector3();
	const up = new THREE.Vector3();

	let high = car.state.highBeam;
	let level = 0; // multiplicateur d'allumage (filament qui chauffe)
	let brake = 0;
	let rev = 0;

	function applyBeam() {
		const tex = high ? highTex : lowTex;
		for (const { spot } of heads) {
			spot.map = tex;
			spot.distance = high ? TUNE.highDistance : TUNE.lowDistance;
			spot.angle = TUNE.beamAngle;
			spot.penumbra = TUNE.penumbra;
		}
	}
	applyBeam();

	return {
		lights: [...heads.map((h) => h.spot), tail, fill],
		update(dt) {
			const s = car.state;
			if (s.highBeam !== high) {
				high = s.highBeam;
				applyBeam();
				// Bascule de filament : brève baisse, puis remontée.
				level = Math.min(level, 0.55);
			}
			if (import.meta.env.DEV) applyBeam();
			level += (1 - level) * damp(14, dt);
			const cd = (high ? TUNE.highCd : TUNE.lowCd) * level;
			color.setHex(TUNE.headlight);

			for (const { spot, anchor } of heads) {
				anchor.updateWorldMatrix(true, false);
				const e = anchor.matrixWorld.elements;
				spot.position.set(e[12], e[13], e[14]);
				// -Z local de l'ancre = axe du faisceau ; +Y local = haut de la texture.
				spot.target.position.set(e[12] - e[8] * 10, e[13] - e[9] * 10, e[14] - e[10] * 10);
				spot.shadow.camera.up.set(e[4], e[5], e[6]).normalize();
				spot.color.copy(color);
				spot.intensity = cd;
			}

			// Feux arrière : entre les deux optiques, visant ~35° sous l'horizontale vers l'arrière.
			car.object.updateWorldMatrix(true, false);
			const m = car.object.matrixWorld.elements;
			up.set(m[4], m[5], m[6]).normalize();
			car.anchors.taillightL.getWorldPosition(va);
			car.anchors.taillightR.getWorldPosition(vb);
			back.set(0, 0, 1).transformDirection(car.anchors.taillightL.matrixWorld);
			tail.position.addVectors(va, vb).multiplyScalar(0.5).addScaledVector(back, 0.12);
			tail.target.position.copy(tail.position).addScaledVector(back, 3).addScaledVector(up, -2.1);
			brake += ((s.braking ? 1 : 0) - brake) * damp(30, dt);
			rev += ((s.reversing ? 1 : 0) - rev) * damp(20, dt);
			tailColor.setHex(TUNE.tail);
			reverseColor.setHex(TUNE.reverse);
			const red = TUNE.tailCd + brake * (TUNE.brakeCd - TUNE.tailCd);
			const white = rev * TUNE.reverseCd;
			tail.intensity = red + white;
			tail.color.copy(tailColor).lerp(reverseColor, white / Math.max(red + white, 1e-6));

			// Contre-jour : au-dessus et en arrière de la caisse, côté caméra de poursuite.
			fill.position.copy(s.position).addScaledVector(up, TUNE.fillUp).addScaledVector(s.forward, -TUNE.fillBack);
			fill.target.position.copy(s.position).addScaledVector(up, 0.8);
			fill.color.setHex(TUNE.fill);
			fill.intensity = TUNE.fillCd;
			fill.angle = TUNE.fillAngle;
		},
		setShadows(on, mapSize) {
			for (const { spot } of heads) {
				if (spot.shadow.mapSize.x !== mapSize) {
					spot.shadow.mapSize.set(mapSize, mapSize);
					spot.shadow.map?.dispose();
					spot.shadow.map = null;
				}
				spot.castShadow = on;
				if (!on && spot.shadow.map) {
					spot.shadow.map.dispose();
					spot.shadow.map = null;
				}
			}
		},
		dispose() {
			for (const { spot } of heads) {
				scene.remove(spot, spot.target);
				spot.shadow.dispose();
				spot.dispose();
			}
			scene.remove(tail, tail.target, fill, fill.target);
			tail.dispose();
			fill.dispose();
			lowTex.dispose();
			highTex.dispose();
		},
	};
}
