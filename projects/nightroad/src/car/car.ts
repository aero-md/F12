// La voiture : modèle + physique + optiques, derrière l'interface `Car` du contrat.
import * as THREE from 'three';
import { carModel } from '../core/cars';
import type { CarModelId, CarState, CreateCar, WheelState } from '../core/types';
import { LIGHTS, MODEL_PAINT, PAINT_COLOR } from './config';
import { CarPhysics, SUSPENSION } from './dynamics';
import { buildCivic } from './model';
import { CIVIC, profileOf } from './profiles';
import { loadSkin } from './skins';

const SAG = SUSPENSION.sag;
const TAU = Math.PI * 2;

export const createCar: CreateCar = () => {
	const model = buildCivic();
	const object = model.root;
	const mats = model.materials;
	const phys = new CarPhysics(CIVIC);
	const wheel = (): WheelState => ({ contact: new THREE.Vector3(), slip: 0, grounded: true, surface: 'asphalt' });
	const wheels: CarState['wheels'] = [wheel(), wheel(), wheel(), wheel()];

	const state: CarState = {
		position: object.position,
		quaternion: object.quaternion,
		forward: new THREE.Vector3(0, 0, -1),
		velocity: new THREE.Vector3(),
		speed: 0,
		rpm: CIVIC.power.idle,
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
		wheels,
	};
	const spin = [0, 0, 0, 0];

	function sync(dt: number) {
		object.position.set(phys.px, phys.py, phys.pz);
		object.rotation.set(phys.pitch, phys.yaw, phys.roll);
		const cp = Math.cos(phys.pitch);
		state.forward.set(-Math.sin(phys.yaw) * cp, Math.sin(phys.pitch), -Math.cos(phys.yaw) * cp);
		state.velocity.set(phys.vx, phys.vy, phys.vz);
		state.speed = phys.speed;
		state.rpm = phys.engine.rpm;
		state.gear = phys.trans.gear;
		state.throttle = phys.throttle;
		state.brake = phys.brake;
		state.braking = phys.brake > 0.05;
		state.reversing = phys.trans.gear === -1;
		state.steerAngle = phys.steerAngle;
		state.slip = phys.slip;
		state.surface = phys.surface;
		state.airborne = phys.airborne;
		state.impact = phys.impact;
		state.road = phys.hasRoad ? phys.road : null;
		for (let i = 0; i < 4; i++) {
			const w = wheels[i];
			phys.wheelContact(i, w.contact);
			w.slip = phys.wheelSlip[i];
			w.grounded = phys.contact[i];
			w.surface = phys.wheelSurface[i];
		}

		mats.tail.emissiveIntensity = state.braking ? LIGHTS.tailBrake : LIGHTS.tailRunning;
		mats.brake3.emissiveIntensity = state.braking ? LIGHTS.brake3 : 0;
		mats.reverse.emissiveIntensity = state.reversing ? LIGHTS.reverse : 0;
		mats.head.emissiveIntensity = state.highBeam ? LIGHTS.headHigh : LIGHTS.headLow;

		// Roues : débattement, braquage, rotation (arrière bloquées au frein à main).
		const locked = phys.handbrake && Math.abs(phys.speed) > 0.5;
		for (let i = 0; i < 4; i++) {
			const w = model.wheels[i];
			const travel = Math.min(Math.max(phys.compression[i] - SAG, -SAG), SUSPENSION.hard);
			w.pivot.position.y = w.restY + travel;
			if (i < 2) {
				w.pivot.rotation.y = -phys.steerAngle;
				spin[i] -= ((phys.speed + Math.sign(phys.speed || 1) * phys.spin * 6) * dt) / w.restY;
			} else if (!locked) spin[i] -= (phys.speed * dt) / w.restY;
			spin[i] %= TAU;
			w.spinner.rotation.x = spin[i];
		}

		// Ombre de contact : reste au sol, s'efface quand la voiture décolle.
		const g = (phys.ground[0] + phys.ground[1] + phys.ground[2] + phys.ground[3]) / 4;
		const height = phys.py - g;
		model.shadow.position.y = 0.025 - height;
		mats.shadow.opacity = 0.6 * Math.min(1, Math.max(0, 1 - height / 2.5));
	}

	// Modèle affiché (low-poly = Civic) et dernier demandé : seule la dernière demande s'applique.
	let shown: CarModelId = 'civic';
	let wanted: CarModelId | null = null;
	let request = 0;
	let disposed = false;
	function setModel(id: CarModelId) {
		if (id === wanted) return;
		wanted = id;
		// La physique bascule tout de suite ; le visuel suit quand le modèle est chargé.
		phys.setProfile(profileOf(id));
		const ticket = ++request;
		if (typeof document === 'undefined') return; // tests : pas de chargement
		const url = new URL(carModel(id).file, document.baseURI).href;
		loadSkin(url, model.skinMaterials).then(
			(skin) => {
				if (disposed || ticket !== request) {
					skin.dispose();
					return;
				}
				model.applySkin(skin, MODEL_PAINT[id]);
				shown = id;
			},
			(err) => {
				console.warn(`[nightroad] modèle ${id} indisponible, low-poly de repli`, err);
				if (disposed || ticket !== request) return;
				model.applySkin(null, PAINT_COLOR);
				shown = 'civic';
			},
		);
	}

	return {
		object,
		anchors: model.anchors,
		state,
		get specs() {
			return phys.profile.specs;
		},
		get model() {
			return wanted ?? shown;
		},
		setModel,
		update(dt, input, world) {
			phys.update(dt, input, world);
			sync(dt);
		},
		reset(position, heading) {
			phys.reset(position, heading);
			sync(0);
			state.road = null;
		},
		setHighBeam(on) {
			state.highBeam = on;
			mats.head.emissiveIntensity = on ? LIGHTS.headHigh : LIGHTS.headLow;
		},
		dispose() {
			disposed = true;
			object.removeFromParent();
			model.dispose();
		},
	};
};
