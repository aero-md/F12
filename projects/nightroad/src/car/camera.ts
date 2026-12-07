// Caméra de poursuite façon slowroads : une perche de longueur à peu près fixe dont le cap suit la
// voiture avec un retard élastique (elle reste bien derrière dans les épingles), une visée qui
// s'ouvre vers l'intérieur des virages, un FOV qui s'élargit avec la vitesse. Jamais sous le sol.
import { MathUtils, Vector3 } from 'three';
import type { Car, CameraMode, CreateChaseCamera, World } from '../core/types';
import { clamp, damp, newGround } from '../core/util';

export const CHASE = Object.freeze({
	/** Longueur de perche et hauteur au-dessus de la voiture, à l'arrêt et à pleine vitesse. */
	distance: [5.9, 6.9] as const,
	height: [1.7, 1.95] as const,
	/** Vitesse (m/s) de référence pour « pleine vitesse ». */
	speedRef: 50,
	/** Rappel du cap de la caméra vers celui de la voiture, 1/s. */
	yawRate: 3.2,
	/** Retard de cap maximal, rad : au-delà, la caméra est traînée. */
	maxLag: 0.6,
	/** Suivi vertical, 1/s. */
	heightRate: 5,
	/** Garde au sol visée (atteinte en douceur), et garde minimale stricte, m. */
	clearance: 0.6,
	hardClearance: 0.3,
	/** Visée : hauteur de l'ancre, avance (m) à l'arrêt et à pleine vitesse, déport dans les virages. */
	lookAhead: [2.5, 9] as const,
	lookSide: 1.8,
	fov: [58, 70] as const,
	bumperFov: [68, 80] as const,
});

const wrap = (a: number) => a - Math.PI * 2 * Math.floor((a + Math.PI) / (Math.PI * 2));

export const createChaseCamera: CreateChaseCamera = (camera) => {
	let mode: CameraMode = 'chase';
	let yaw = 0;
	let carYawPrev = 0;
	let turnRate = 0;
	let baseY = 0;
	let lift = 0;
	let distance: number = CHASE.distance[0];
	let accelLag = 0;
	let speedPrev = 0;
	let side = 0;
	let fov = camera.fov;
	let resnap = false;
	const ground = newGround();
	const look = new Vector3();
	/** Point d'accroche de la perche : suit la voiture par prédiction, lisse ses petits sauts (murs). */
	const anchor = new Vector3();

	function setFov(target: number, dt: number, instant: boolean) {
		fov = instant ? target : fov + (target - fov) * damp(2, dt);
		if (Math.abs(camera.fov - fov) > 0.01) {
			camera.fov = fov;
			camera.updateProjectionMatrix();
		}
	}

	function place(dt: number, car: Car, world: World, instant: boolean) {
		const s = car.state;
		const f = s.forward;
		const k = clamp(Math.abs(s.speed) / CHASE.speedRef, 0, 1);
		const carYaw = Math.atan2(-f.x, -f.z);

		// Vitesse de lacet (pour la visée) et accélération (pour l'élasticité de la perche).
		if (instant || dt <= 0) {
			turnRate = 0;
			accelLag = 0;
		} else {
			turnRate += (wrap(carYaw - carYawPrev) / dt - turnRate) * damp(4, dt);
			accelLag += (clamp((s.speed - speedPrev) / dt, -10, 10) - accelLag) * damp(3, dt);
		}
		carYawPrev = carYaw;
		speedPrev = s.speed;

		if (mode === 'bumper') {
			car.anchors.bumperCam.getWorldPosition(camera.position);
			car.anchors.bumperCam.getWorldQuaternion(camera.quaternion);
			const floor = world.groundAt(camera.position.x, camera.position.z, ground).height + 0.25;
			if (camera.position.y < floor) camera.position.y = floor;
			setFov(MathUtils.lerp(CHASE.bumperFov[0], CHASE.bumperFov[1], k * k), dt, instant);
			return;
		}

		// Cap visé : celui de la caisse, tiré un peu vers la trajectoire quand ça glisse.
		let target = carYaw;
		const vx = s.velocity.x;
		const vz = s.velocity.z;
		if (s.speed > 2 && vx * vx + vz * vz > 4) {
			const slide = clamp(wrap(Math.atan2(-vx, -vz) - carYaw), -0.5, 0.5);
			target += slide * 0.5 * clamp((s.speed - 2) / 8, 0, 1);
		}
		if (instant) yaw = target;
		else {
			yaw += wrap(target - yaw) * damp(CHASE.yawRate, dt);
			const lag = wrap(target - yaw);
			if (Math.abs(lag) > CHASE.maxLag) yaw = target - Math.sign(lag) * CHASE.maxLag;
		}

		// Hauteur de référence lissée : les bosses et les sauts ne secouent pas l'image.
		const y = s.position.y;
		if (instant) baseY = y;
		else {
			baseY += (y - baseY) * damp(CHASE.heightRate, dt);
			baseY = clamp(baseY, y - 1.2, y + 1.2);
		}

		if (instant) anchor.copy(s.position);
		else {
			anchor.addScaledVector(s.velocity, dt).lerp(s.position, damp(12, dt));
			if (anchor.distanceToSquared(s.position) > 2.25) anchor.copy(s.position);
		}
		const ax = anchor.x - s.position.x;
		const az = anchor.z - s.position.z;

		const wantDist = MathUtils.lerp(CHASE.distance[0], CHASE.distance[1], k) + clamp(accelLag * 0.06, -0.4, 0.5);
		distance = instant ? wantDist : distance + (wantDist - distance) * damp(3, dt);
		const bx = Math.sin(yaw);
		const bz = Math.cos(yaw);
		const px = anchor.x + bx * distance;
		const pz = anchor.z + bz * distance;
		let py = baseY + MathUtils.lerp(CHASE.height[0], CHASE.height[1], k);

		// Sol sous la caméra et à mi-perche : on monte vite mais sans saut, on redescend en douceur.
		// Plancher dur plus bas : jamais sous le terrain, même pendant la montée.
		const ground1 = world.groundAt(px, pz, ground).height;
		const g1 = ground1 + CHASE.clearance;
		const g2 = world.groundAt(anchor.x + bx * distance * 0.5, anchor.z + bz * distance * 0.5, ground).height + CHASE.clearance + 0.3;
		const need = Math.max(0, Math.max(g1, g2) - py);
		lift = instant ? need : lift + (need - lift) * damp(need > lift ? 10 : 1.5, dt);
		py += lift;
		const floor = ground1 + CHASE.hardClearance;
		if (py < floor) py = floor;
		camera.position.set(px, py, pz);

		// Visée : l'ancre, un peu devant, et vers l'intérieur du virage.
		const wantSide = clamp(-turnRate * CHASE.lookSide, -CHASE.lookSide, CHASE.lookSide) * clamp(s.speed / 6, 0, 1);
		side = instant ? wantSide : side + (wantSide - side) * damp(2.5, dt);
		const ahead = MathUtils.lerp(CHASE.lookAhead[0], CHASE.lookAhead[1], k) * (s.speed >= 0 ? 1 : 0.3);
		car.anchors.cameraTarget.getWorldPosition(look);
		const fx = -Math.sin(carYaw);
		const fz = -Math.cos(carYaw);
		look.x += fx * ahead - fz * side + ax;
		look.z += fz * ahead + fx * side + az;
		camera.up.set(0, 1, 0);
		camera.lookAt(look);
		setFov(MathUtils.lerp(CHASE.fov[0], CHASE.fov[1], Math.pow(k, 1.5)), dt, instant);
	}

	return {
		get mode() {
			return mode;
		},
		setMode(m) {
			if (m !== mode) resnap = true;
			mode = m;
		},
		update(dt, car, world) {
			place(dt, car, world, resnap);
			resnap = false;
		},
		snap(car, world) {
			place(0, car, world, true);
		},
	};
};
