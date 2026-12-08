// Implémentations minimales du contrat. Zone du chef, ne pas modifier.
// Elles servent de point de départ (chaque zone les remplace par son module) et de repli :
// `?stub=world,car,camera,night,ui,audio` force le stub d'une zone, par ex. quand le module
// d'un voisin est cassé en cours de chantier.
import * as THREE from 'three';
import type {
	Audio,
	CameraMode,
	Car,
	CarInput,
	CarModelId,
	CarState,
	CreateAudio,
	CreateCar,
	CreateChaseCamera,
	CreateFx,
	CreateNight,
	CreateUi,
	CreateWorld,
	InputAction,
	Ui,
	World,
} from './types';
import { clamp, damp, newGround, newRoadFrame, newRoadProjection } from './util';

const Y = new THREE.Vector3(0, 1, 0);

function disposeTree(root: THREE.Object3D) {
	root.traverse((o) => {
		const m = o as THREE.Mesh;
		if (m.geometry) m.geometry.dispose();
		const mat = m.material as THREE.Material | THREE.Material[] | undefined;
		if (Array.isArray(mat)) mat.forEach((x) => x.dispose());
		else mat?.dispose();
	});
}

/* ── Monde : route droite vers -Z, sol plat ─────────────────────────────────── */

export const createWorld: CreateWorld = () => {
	const W = 6;
	const object = new THREE.Group();
	object.name = 'world(stub)';

	const ground = new THREE.Mesh(
		new THREE.PlaneGeometry(2000, 2000).rotateX(-Math.PI / 2),
		new THREE.MeshStandardMaterial({ color: 0x1b2617, roughness: 1 }),
	);
	const road = new THREE.Mesh(
		new THREE.PlaneGeometry(W, 2000).rotateX(-Math.PI / 2),
		new THREE.MeshStandardMaterial({ color: 0x2b2b30, roughness: 0.9 }),
	);
	const DASHES = 200;
	const dashes = new THREE.InstancedMesh(
		new THREE.PlaneGeometry(0.12, 3).rotateX(-Math.PI / 2),
		new THREE.MeshStandardMaterial({ color: 0xd8d8d0, roughness: 0.6 }),
		DASHES,
	);
	const POSTS = 100;
	const posts = new THREE.InstancedMesh(
		new THREE.BoxGeometry(0.12, 1, 0.12).translate(0, 0.5, 0),
		new THREE.MeshStandardMaterial({ color: 0xdddddd, roughness: 0.5 }),
		POSTS,
	);
	object.add(ground, road, dashes, posts);

	const m = new THREE.Matrix4();
	let base = NaN;
	function layout(focusZ: number) {
		const b = Math.round(focusZ / 50) * 50;
		if (b === base) return;
		base = b;
		ground.position.set(0, -0.01, b);
		road.position.set(0, 0, b);
		for (let i = 0; i < DASHES; i++) dashes.setMatrixAt(i, m.makeTranslation(0, 0.01, b + 1000 - i * 10));
		for (let i = 0; i < POSTS; i++) {
			const side = i % 2 ? 1 : -1;
			posts.setMatrixAt(i, m.makeTranslation(side * (W / 2 + 1), 0, b + 1000 - Math.floor(i / 2) * 40));
		}
		dashes.instanceMatrix.needsUpdate = true;
		posts.instanceMatrix.needsUpdate = true;
	}
	layout(0);

	const world: World = {
		object,
		update(_dt, focus) {
			layout(focus.z);
		},
		sample(s, out = newRoadFrame()) {
			out.s = s;
			out.position.set(0, 0, -s);
			out.tangent.set(0, 0, -1);
			out.up.set(0, 1, 0);
			out.right.set(1, 0, 0);
			out.width = W;
			return out;
		},
		project(p, _hintS, out = newRoadProjection()) {
			out.s = Math.max(0, -p.z);
			world.sample(out.s, out.frame);
			out.lateral = p.x;
			out.wallLeft = -(W / 2 + 1.5);
			out.wallRight = W / 2 + 1.5;
			return out;
		},
		groundAt(x, _z, out = newGround()) {
			out.height = 0;
			out.normal.set(0, 1, 0);
			const a = Math.abs(x);
			out.surface = a <= W / 2 ? 'asphalt' : a <= W / 2 + 0.8 ? 'gravel' : 'grass';
			return out;
		},
		spawn() {
			return { position: new THREE.Vector3(W / 4, 0, -10), heading: new THREE.Vector3(0, 0, -1) };
		},
		setQuality() {},
		dispose() {
			disposeTree(object);
		},
	};
	return world;
};

/* ── Voiture : une boîte, physique cinématique ─────────────────────────────── */

export const createCar: CreateCar = () => {
	const object = new THREE.Group();
	object.name = 'car(stub)';
	const paint = new THREE.MeshStandardMaterial({ color: 0x8a1020, roughness: 0.4, metalness: 0.3 });
	const glass = new THREE.MeshStandardMaterial({ color: 0x0b0f14, roughness: 0.1, metalness: 0.6 });
	const tyre = new THREE.MeshStandardMaterial({ color: 0x111111, roughness: 0.9 });
	const head = new THREE.MeshStandardMaterial({ color: 0xffffff, emissive: 0xfff1d0, emissiveIntensity: 2 });
	const tail = new THREE.MeshStandardMaterial({ color: 0x400000, emissive: 0xff1010, emissiveIntensity: 0.6 });

	const body = new THREE.Mesh(new THREE.BoxGeometry(1.7, 0.7, 4.2), paint);
	body.position.y = 0.6;
	const cabin = new THREE.Mesh(new THREE.BoxGeometry(1.5, 0.5, 2.2), glass);
	cabin.position.set(0, 1.2, 0.3);
	object.add(body, cabin);

	const R = 0.29;
	const wheelGeo = new THREE.CylinderGeometry(R, R, 0.2, 14).rotateZ(Math.PI / 2);
	const wheels: { pivot: THREE.Object3D; mesh: THREE.Mesh; front: boolean }[] = [];
	for (const [x, z] of [[-0.74, -1.31], [0.74, -1.31], [-0.74, 1.31], [0.74, 1.31]] as const) {
		const pivot = new THREE.Object3D();
		pivot.position.set(x, R, z);
		const mesh = new THREE.Mesh(wheelGeo, tyre);
		pivot.add(mesh);
		object.add(pivot);
		wheels.push({ pivot, mesh, front: z < 0 });
	}

	const anchor = (x: number, y: number, z: number) => {
		const o = new THREE.Object3D();
		o.position.set(x, y, z);
		object.add(o);
		return o;
	};
	const anchors = {
		headlightL: anchor(-0.6, 0.7, -2.11),
		headlightR: anchor(0.6, 0.7, -2.11),
		taillightL: anchor(-0.62, 0.8, 2.11),
		taillightR: anchor(0.62, 0.8, 2.11),
		cameraTarget: anchor(0, 1.0, 0),
		bumperCam: anchor(0, 0.75, -2.2),
	};
	for (const a of [anchors.headlightL, anchors.headlightR]) {
		const lamp = new THREE.Mesh(new THREE.BoxGeometry(0.35, 0.15, 0.04), head);
		a.add(lamp);
	}
	for (const a of [anchors.taillightL, anchors.taillightR]) {
		const lamp = new THREE.Mesh(new THREE.BoxGeometry(0.3, 0.15, 0.04), tail);
		a.add(lamp);
	}

	const specs = Object.freeze({
		idleRpm: 800,
		redlineRpm: 8200,
		vtecRpm: 5600,
		gearCount: 4,
		topSpeed: 55,
		cylinders: 4,
		layout: 'inline' as const,
		turbo: false,
	});
	const GEAR_TOP = [0, 14, 25, 38, 55]; // vitesse (m/s) au rupteur sur chaque rapport

	const state: CarState = {
		position: object.position,
		quaternion: object.quaternion,
		forward: new THREE.Vector3(0, 0, -1),
		velocity: new THREE.Vector3(),
		speed: 0,
		rpm: specs.idleRpm,
		gear: 1,
		throttle: 0,
		brake: 0,
		braking: false,
		reversing: false,
		steerAngle: 0,
		slip: 0,
		surface: 'asphalt',
		airborne: false,
		highBeam: false,
		impact: 0,
		road: null,
		wheels: [0, 1, 2, 3].map(() => ({
			contact: new THREE.Vector3(),
			slip: 0,
			grounded: true,
			surface: 'asphalt' as const,
		})) as unknown as CarState['wheels'],
	};
	const proj = newRoadProjection();
	const ground = newGround();
	let yaw = 0;

	let model: CarModelId = 'civic';
	const car: Car = {
		object,
		anchors,
		state,
		specs,
		get model() {
			return model;
		},
		setModel(id) {
			model = id; // le stub garde sa boîte
		},
		update(dt, input, world) {
			const v = state.speed;
			let accel = 0;
			let reversing = false;
			if (input.brake > 0 && v <= 0.5 && input.throttle === 0) {
				accel = v > -6 ? -3 * input.brake : 0;
				reversing = true;
			} else {
				accel = input.throttle * 5 * (1 - Math.max(0, v) / specs.topSpeed);
				if (v > 0.1) accel -= input.brake * 9;
			}
			if (input.handbrake) accel -= Math.sign(v) * 6;
			accel -= v * 0.04 + Math.sign(v) * 0.2;
			let speed = v + accel * dt;
			if (Math.abs(speed) < 0.05 && input.throttle === 0) speed = 0;

			const maxSteer = 0.55 / (1 + Math.abs(speed) / 12);
			state.steerAngle = input.steer * maxSteer;
			yaw -= (speed * Math.tan(state.steerAngle)) / 2.62 * dt;
			state.forward.set(-Math.sin(yaw), 0, -Math.cos(yaw));
			object.position.addScaledVector(state.forward, speed * dt);

			state.impact = 0;
			world.project(object.position, state.road?.s, proj);
			const margin = 0.85;
			const right = proj.frame.right;
			if (proj.lateral < proj.wallLeft + margin) {
				object.position.addScaledVector(right, proj.wallLeft + margin - proj.lateral);
				state.impact = Math.abs(speed);
				speed *= 0.5;
			} else if (proj.lateral > proj.wallRight - margin) {
				object.position.addScaledVector(right, proj.wallRight - margin - proj.lateral);
				state.impact = Math.abs(speed);
				speed *= 0.5;
			}
			state.road = proj;

			world.groundAt(object.position.x, object.position.z, ground);
			object.position.y = ground.height;
			object.quaternion.setFromAxisAngle(Y, yaw);

			const a = Math.abs(speed);
			let gear = 1;
			while (gear < specs.gearCount && a > GEAR_TOP[gear] * 0.85) gear++;
			state.gear = reversing || speed < -0.1 ? -1 : gear;
			const top = state.gear === -1 ? 10 : GEAR_TOP[gear];
			state.rpm = clamp(specs.idleRpm + (a / top) * specs.redlineRpm, specs.idleRpm, specs.redlineRpm);

			state.speed = speed;
			state.velocity.copy(state.forward).multiplyScalar(speed);
			state.throttle = input.throttle;
			state.brake = input.brake;
			state.braking = input.brake > 0 && !reversing;
			state.reversing = state.gear === -1;
			state.surface = ground.surface;
			state.slip = clamp(Math.abs(state.steerAngle) * a * 0.03 + (input.handbrake && a > 2 ? 0.8 : 0), 0, 1);
			tail.emissiveIntensity = state.braking ? 3 : 0.6;

			wheels.forEach((w, i) => {
				w.mesh.rotation.x -= (speed * dt) / R;
				if (w.front) w.pivot.rotation.y = -state.steerAngle;
				const ws = state.wheels[i];
				w.pivot.getWorldPosition(ws.contact);
				ws.contact.y = ground.height;
				ws.slip = state.slip;
				ws.surface = ground.surface;
			});
		},
		reset(position, heading) {
			object.position.copy(position);
			yaw = Math.atan2(-heading.x, -heading.z);
			object.quaternion.setFromAxisAngle(Y, yaw);
			state.forward.set(-Math.sin(yaw), 0, -Math.cos(yaw));
			state.speed = 0;
			state.velocity.set(0, 0, 0);
			state.rpm = specs.idleRpm;
			state.gear = 1;
			state.road = null;
		},
		setHighBeam(on) {
			state.highBeam = on;
		},
		dispose() {
			disposeTree(object);
		},
	};
	return car;
};

/* ── Caméra : poursuite lissée, ou pare-chocs ──────────────────────────────── */

export const createChaseCamera: CreateChaseCamera = (camera) => {
	let mode: CameraMode = 'chase';
	const pos = new THREE.Vector3();
	const desired = new THREE.Vector3();
	const look = new THREE.Vector3();
	const ground = newGround();

	function place(dt: number, car: Car, world: Parameters<Car['update']>[2], instant: boolean) {
		const s = car.state;
		if (mode === 'bumper') {
			car.anchors.bumperCam.getWorldPosition(camera.position);
			look.copy(camera.position).addScaledVector(s.forward, 10);
			camera.lookAt(look);
			pos.copy(camera.position);
			return;
		}
		desired.copy(s.position).addScaledVector(s.forward, -6.5);
		desired.y += 2.3;
		if (instant) pos.copy(desired);
		else pos.lerp(desired, damp(5, dt));
		const floor = world.groundAt(pos.x, pos.z, ground).height + 0.6;
		if (pos.y < floor) pos.y = floor;
		camera.position.copy(pos);
		car.anchors.cameraTarget.getWorldPosition(look).addScaledVector(s.forward, 3);
		camera.lookAt(look);
	}

	return {
		get mode() {
			return mode;
		},
		setMode(m) {
			mode = m;
		},
		setSpeedFx() {}, // le stub n'a pas d'effets de vitesse
		update(dt, car, world) {
			place(dt, car, world, false);
		},
		snap(car, world) {
			place(0, car, world, true);
		},
	};
};

/* ── Nuit : fond uni, brouillard, deux spots ───────────────────────────────── */

export const createNight: CreateNight = ({ renderer, scene, camera, car, quality }) => {
	renderer.toneMapping = THREE.ACESFilmicToneMapping;
	renderer.toneMappingExposure = 1;
	renderer.outputColorSpace = THREE.SRGBColorSpace;
	scene.background = new THREE.Color(0x060913);
	scene.fog = new THREE.FogExp2(0x060913, 0.012);

	const hemi = new THREE.HemisphereLight(0x3a4d75, 0x101214, 1.2);
	const moon = new THREE.DirectionalLight(0x9fb4ff, 0.6);
	moon.position.set(-50, 80, 30);
	const spots = [car.anchors.headlightL, car.anchors.headlightR].map((anchor) => {
		const spot = new THREE.SpotLight(0xffe9c4, 4000, 90, 0.5, 0.6, 2);
		scene.add(spot, spot.target);
		return { spot, anchor };
	});
	scene.add(hemi, moon);

	const aim = new THREE.Vector3();
	let q = quality;
	let size = { w: 1, h: 1, dpr: 1 };
	const applySize = () => {
		const cap = q === 'low' ? 1 : q === 'medium' ? 1.5 : 2;
		renderer.setPixelRatio(Math.min(size.dpr, cap));
		renderer.setSize(size.w, size.h);
	};

	return {
		update() {
			const high = car.state.highBeam;
			for (const { spot, anchor } of spots) {
				anchor.getWorldPosition(spot.position);
				anchor.localToWorld(aim.set(0, high ? -0.2 : -0.7, -25));
				spot.target.position.copy(aim);
				spot.intensity = high ? 9000 : 4000;
				spot.distance = high ? 160 : 90;
				spot.angle = high ? 0.42 : 0.5;
			}
		},
		render() {
			renderer.render(scene, camera);
		},
		resize(w, h, dpr) {
			size = { w, h, dpr };
			applySize();
		},
		setQuality(next) {
			q = next;
			applySize();
		},
		dispose() {
			scene.remove(hemi, moon);
			for (const { spot } of spots) scene.remove(spot, spot.target);
		},
	};
};

/* ── Cockpit : clavier seulement, HUD texte, écran de démarrage ────────────── */

export const createUi: CreateUi = (root, hooks) => {
	const keys = new Set<string>();
	const actions: InputAction[] = [];
	let started = false;
	let paused = false;
	let steer = 0;

	const overlay = document.createElement('div');
	overlay.style.cssText =
		'position:absolute;inset:0;display:grid;place-items:center;pointer-events:auto;cursor:pointer;' +
		'font:600 14px/1.6 ui-monospace,monospace;color:#cfd6e6;letter-spacing:.2em;text-align:center;background:#0008';
	overlay.innerHTML = 'NIGHT ROAD<br><span style="opacity:.6;font-weight:400">clic ou touche pour démarrer · stub cockpit</span>';
	const hud = document.createElement('div');
	hud.style.cssText = 'position:absolute;left:16px;bottom:14px;font:600 14px ui-monospace,monospace;color:#cfd6e6;text-shadow:0 0 4px #000';
	root.append(hud, overlay);

	const start = () => {
		if (started) return;
		started = true;
		overlay.remove();
		hooks.onStart();
	};
	const setPaused = (p: boolean) => {
		if (!started || p === paused) return;
		paused = p;
		hooks.onPauseChange(p);
	};
	const onDown = (e: KeyboardEvent) => {
		if (!started) {
			start();
			return;
		}
		if (e.repeat) return;
		keys.add(e.code);
		if (e.code === 'KeyH') actions.push('toggleHighBeam');
		else if (e.code === 'KeyC') actions.push('toggleCamera');
		else if (e.code === 'KeyR') actions.push('resetCar');
		else if (e.code === 'KeyN') hooks.onNewRoad();
		else if (e.code === 'Escape' || e.code === 'KeyP') setPaused(!paused);
	};
	const onUp = (e: KeyboardEvent) => keys.delete(e.code);
	const onBlur = () => keys.clear();
	overlay.addEventListener('pointerdown', start);
	addEventListener('keydown', onDown);
	addEventListener('keyup', onUp);
	addEventListener('blur', onBlur);

	const has = (...codes: string[]) => codes.some((c) => keys.has(c));

	const ui: Ui = {
		input: {
			read(dt) {
				const target = (has('ArrowRight', 'KeyD') ? 1 : 0) - (has('ArrowLeft', 'KeyA') ? 1 : 0);
				steer += (target - steer) * damp(target === 0 ? 10 : 5, dt);
				const out: CarInput = {
					throttle: has('ArrowUp', 'KeyW') ? 1 : 0,
					brake: has('ArrowDown', 'KeyS') ? 1 : 0,
					steer,
					handbrake: has('Space'),
				};
				return out;
			},
			consumeActions() {
				return actions.splice(0);
			},
		},
		get started() {
			return started;
		},
		get paused() {
			return paused;
		},
		update(_dt, s, _specs, info) {
			const g = s.gear === -1 ? 'R' : s.gear === 0 ? 'N' : String(s.gear);
			hud.textContent = `${Math.round(Math.abs(s.speed) * 3.6)} km/h · ${g} · ${Math.round(s.rpm)} tr/min · ${info.fps} fps${paused ? ' · PAUSE' : ''}`;
		},
		dispose() {
			removeEventListener('keydown', onDown);
			removeEventListener('keyup', onUp);
			removeEventListener('blur', onBlur);
			hud.remove();
			overlay.remove();
		},
	};
	return ui;
};

/* ── Effets : aucun ────────────────────────────────────────────────────────── */

export const createFx: CreateFx = () => ({
	update() {},
	reset() {},
	setQuality() {},
	dispose() {},
});

/* ── Audio : muet ──────────────────────────────────────────────────────────── */

export const createAudio: CreateAudio = () => {
	const audio: Audio = {
		async start() {},
		update() {},
		setVolume() {},
		setPaused() {},
		dispose() {},
	};
	return audio;
};
