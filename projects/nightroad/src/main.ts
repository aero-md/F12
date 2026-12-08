// Boucle de jeu et câblage des zones. Zone du chef : on n'y touche pas, on demande.
import './core/base.css';
import * as THREE from 'three';
import { createAudio as realAudio } from './audio';
import { createFx as realFx } from './fx';
import { createCar as realCar, createChaseCamera as realCamera } from './car';
import { settings, type Settings } from './core/settings';
import { shared } from './core/shared';
import * as stubs from './core/stubs';
import type { CarInput, InputAction, World } from './core/types';
import { createNight as realNight } from './night';
import { createUi as realUi } from './ui';
import { createWorld as realWorld } from './world';

/* ── Paramètres d'URL ───────────────────────────────────────────────────────
 * ?seed=123        route donnée (entier 32 bits), sinon tirée au hasard
 * ?stub=world,car  force le stub de zones (world, car, camera, night, fx, ui, audio)
 */
const params = new URLSearchParams(location.search);
const stubbed = new Set((params.get('stub') ?? '').split(',').map((s) => s.trim()).filter(Boolean));
const pick = <T>(zone: string, real: T, stub: T): T => (stubbed.has(zone) ? stub : real);

const createWorld = pick('world', realWorld, stubs.createWorld);
const createCar = pick('car', realCar, stubs.createCar);
const createChaseCamera = pick('camera', realCamera, stubs.createChaseCamera);
const createNight = pick('night', realNight, stubs.createNight);
const createUi = pick('ui', realUi, stubs.createUi);
const createAudio = pick('audio', realAudio, stubs.createAudio);
const createFx = pick('fx', realFx, stubs.createFx);
if (stubbed.size) console.info('[nightroad] stubs :', [...stubbed].join(', '));

const randomSeed = () => crypto.getRandomValues(new Uint32Array(1))[0];
function parseSeed(): number {
	const raw = params.get('seed');
	if (raw && /^\d{1,10}$/.test(raw) && Number(raw) <= 0xffffffff) return Number(raw);
	return randomSeed();
}

/* ── Scène ──────────────────────────────────────────────────────────────── */

const gameEl = document.getElementById('game') as HTMLElement;
const uiEl = document.getElementById('ui') as HTMLElement;

const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
gameEl.appendChild(renderer.domElement);
const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(60, 1, 0.1, 3000);

let seed = parseSeed();
let world: World = createWorld({ seed, quality: settings.get().quality });
scene.add(world.object);

const car = createCar();
car.setModel(settings.get().car);
scene.add(car.object);

const chase = createChaseCamera(camera);
chase.setMode(settings.get().camera);
chase.setSpeedFx(settings.get().speedFx);

const night = createNight({ renderer, scene, camera, car, quality: settings.get().quality });
const fx = createFx({ scene, car, quality: settings.get().quality });
const audio = createAudio();
const applyVolume = (s: Readonly<Settings>) => audio.setVolume(s.muted ? 0 : s.volume);
applyVolume(settings.get());

let odometer = 0;

function placeAtSpawn() {
	const sp = world.spawn();
	world.update(0, sp.position);
	car.reset(sp.position, sp.heading);
	chase.snap(car, world);
	fx.reset();
}

function resetCar() {
	const p = world.project(car.state.position, car.state.road?.s);
	const f = world.sample(p.s);
	const pos = f.position.clone().addScaledVector(f.right, f.width / 4);
	car.reset(pos, f.tangent);
	chase.snap(car, world);
	fx.reset();
}

function newRoad() {
	seed = randomSeed();
	scene.remove(world.object);
	world.dispose();
	world = createWorld({ seed, quality: settings.get().quality });
	scene.add(world.object);
	odometer = 0;
	placeAtSpawn();
	const url = new URL(location.href);
	url.searchParams.set('seed', String(seed));
	history.replaceState(null, '', url);
}

const ui = createUi(uiEl, {
	onStart() {
		audio.start().catch((err) => console.warn('[nightroad] audio', err));
	},
	onPauseChange(paused) {
		audio.setPaused(paused);
	},
	onNewRoad: newRoad,
});

function handle(action: InputAction) {
	switch (action) {
		case 'toggleHighBeam':
			car.setHighBeam(!car.state.highBeam);
			break;
		case 'toggleCamera':
			settings.set({ camera: chase.mode === 'chase' ? 'bumper' : 'chase' });
			break;
		case 'resetCar':
			resetCar();
			break;
	}
}

settings.subscribe((next, prev) => {
	if (next.quality !== prev.quality) {
		world.setQuality(next.quality);
		night.setQuality(next.quality);
		fx.setQuality(next.quality);
	}
	if (next.volume !== prev.volume || next.muted !== prev.muted) applyVolume(next);
	if (next.camera !== prev.camera) chase.setMode(next.camera);
	if (next.speedFx !== prev.speedFx) chase.setSpeedFx(next.speedFx);
	if (next.car !== prev.car) car.setModel(next.car);
});

function resize() {
	const w = gameEl.clientWidth || innerWidth;
	const h = gameEl.clientHeight || innerHeight;
	camera.aspect = w / h;
	camera.updateProjectionMatrix();
	night.resize(w, h, devicePixelRatio || 1);
}
addEventListener('resize', resize);
resize();
placeAtSpawn();

/* ── Boucle ─────────────────────────────────────────────────────────────── */

const NEUTRAL: Readonly<CarInput> = Object.freeze({ throttle: 0, brake: 0, steer: 0, handbrake: false });
const hlL = new THREE.Vector3();
const hlR = new THREE.Vector3();
let last = -1;
let fps = 0;
let fpsFrames = 0;
let fpsTime = 0;

renderer.setAnimationLoop((now: number) => {
	const raw = last < 0 ? 0 : (now - last) / 1000;
	last = now;
	const dt = Math.min(raw, 1 / 20);

	fpsFrames++;
	fpsTime += raw;
	if (fpsTime >= 0.5) {
		fps = Math.round(fpsFrames / fpsTime);
		fpsFrames = 0;
		fpsTime = 0;
	}

	const paused = ui.paused;
	if (!ui.started) {
		ui.input.consumeActions();
		car.update(dt, NEUTRAL, world);
	} else if (!paused) {
		for (const a of ui.input.consumeActions()) handle(a);
		car.update(dt, ui.input.read(dt), world);
		odometer += Math.abs(car.state.speed) * dt;
	}
	if (!paused) shared.uTime.value += dt;

	world.update(dt, car.state.position);
	if (!paused) fx.update(dt);

	car.anchors.headlightL.getWorldPosition(hlL);
	car.anchors.headlightR.getWorldPosition(hlR);
	shared.uHeadlightPos.value.addVectors(hlL, hlR).multiplyScalar(0.5);
	car.anchors.headlightL.getWorldDirection(shared.uHeadlightDir.value).negate();
	shared.uHighBeam.value = car.state.highBeam ? 1 : 0;

	if (!paused) chase.update(dt, car, world);
	night.update(dt);
	audio.update(dt, car.state, car.specs);
	ui.update(dt, car.state, car.specs, { fps, odometer, seed });
	night.render();
});

/* Console de dev : `nightroad.car.state`, `nightroad.world.sample(100)`… */
if (import.meta.env.DEV) {
	Object.assign(globalThis, {
		nightroad: {
			THREE,
			scene,
			camera,
			renderer,
			car,
			chase,
			night,
			fx,
			ui,
			audio,
			settings,
			shared,
			get world() {
				return world;
			},
		},
	});
}
