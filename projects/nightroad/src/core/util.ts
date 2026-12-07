// Fabriques des objets `out` du contrat et petites aides partagées. Zone du chef.
import { Vector3 } from 'three';
import type { Ground, RoadFrame, RoadProjection } from './types';

export function newRoadFrame(): RoadFrame {
	return {
		s: 0,
		position: new Vector3(),
		tangent: new Vector3(0, 0, -1),
		up: new Vector3(0, 1, 0),
		right: new Vector3(1, 0, 0),
		width: 0,
	};
}

export function newRoadProjection(): RoadProjection {
	return { s: 0, lateral: 0, frame: newRoadFrame(), wallLeft: -Infinity, wallRight: Infinity };
}

export function newGround(): Ground {
	return { height: 0, normal: new Vector3(0, 1, 0), surface: 'asphalt' };
}

export function copyRoadFrame(from: RoadFrame, to: RoadFrame): RoadFrame {
	to.s = from.s;
	to.position.copy(from.position);
	to.tangent.copy(from.tangent);
	to.up.copy(from.up);
	to.right.copy(from.right);
	to.width = from.width;
	return to;
}

export const clamp = (v: number, lo: number, hi: number) => (v < lo ? lo : v > hi ? hi : v);

/** Lissage exponentiel indépendant du framerate : facteur à passer à lerp. */
export const damp = (rate: number, dt: number) => 1 - Math.exp(-rate * dt);
