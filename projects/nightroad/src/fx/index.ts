// Zone « effets » : traces de pneus et fumée de glisse. Deux appels de dessin au total.
// Tout est en espace monde et ajouté à la scène par le module. Réglages dans tune.ts (`?tune`).
import * as THREE from 'three';
import { shared } from '../core/shared';
import type { CreateFx, Fx, Quality } from '../core/types';
import { createSmoke } from './smoke';
import { createTraces } from './traces';
import { PRESETS } from './tune';

const Y = new THREE.Vector3(0, 1, 0);

export const createFx: CreateFx = ({ scene, car, quality }) => {
	let q: Quality = quality;
	const traces = createTraces(PRESETS[q]);
	const smoke = createSmoke(PRESETS[q]);
	scene.add(traces.mesh, smoke.mesh);
	const up = new THREE.Vector3();

	// traces et smoke exposés pour les tests et la console de dev.
	const fx: Fx & { readonly traces: typeof traces; readonly smoke: typeof smoke } = {
		traces,
		smoke,
		update(dt) {
			const now = shared.uTime.value;
			up.copy(Y).applyQuaternion(car.state.quaternion);
			traces.update(car.state, up, now);
			smoke.update(car, now, dt);
		},
		reset() {
			traces.clear();
			smoke.clear();
		},
		setQuality(next) {
			if (next === q) return;
			q = next;
			traces.configure(PRESETS[q]);
			smoke.configure(PRESETS[q]);
		},
		dispose() {
			traces.dispose();
			smoke.dispose();
		},
	};
	return fx;
};
