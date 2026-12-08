// Fusion des trois sources de commandes (clavier, manette, tactile) en un CarInput lissé.
// Les sources écrivent leurs champs ; `read(dt)` combine. Zéro allocation par frame.
import type { CarInput, Input, InputAction } from '../core/types';
import { approach, stepKeyboardSteer, stepPedal } from './steering';

const clamp = (v: number, lo: number, hi: number) => (v < lo ? lo : v > hi ? hi : v);

/** Codes physiques (e.code) : ZQSD en AZERTY tombe sur WASD en QWERTY. */
export const DRIVE_CODES: ReadonlySet<string> = new Set([
	'ArrowUp',
	'ArrowDown',
	'ArrowLeft',
	'ArrowRight',
	'KeyW',
	'KeyA',
	'KeyS',
	'KeyD',
	'Space',
]);

export class Controls implements Input {
	/** Touches de conduite enfoncées (e.code). */
	readonly keys = new Set<string>();
	/** Vitesse de la voiture (m/s), fournie par ui.update : le volant au clavier s'adoucit avec. */
	speed = 0;
	/** Dérive de la voiture (rad, `slideAngle`), fournie par ui.update : contre-braquage plus vif. */
	slide = 0;

	/* Manette, écrite par GamepadSource à chaque frame. */
	padSteer = 0;
	padThrottle = 0;
	padBrake = 0;
	padHandbrake = false;
	/** Croix gauche/droite : traitée comme le clavier (rampe). */
	padDpadX = 0;

	/* Tactile, écrit par les commandes à l'écran. */
	touchHeld = false;
	touchTarget = 0;
	touchGas = false;
	touchBrake = false;
	touchHandbrake = false;

	private kbSteer = 0;
	private touchSteer = 0;
	private gas = 0;
	private brk = 0;
	private queue: InputAction[] = [];
	private spare: InputAction[] = [];
	private readonly out: CarInput = { throttle: 0, brake: 0, steer: 0, handbrake: false };

	/** Braquage tactile courant (affichage du curseur). */
	get touchSteerValue(): number {
		return this.touchSteer;
	}

	push(a: InputAction): void {
		if (this.queue.length < 16) this.queue.push(a);
	}

	read(dt: number): CarInput {
		const k = this.keys;
		const right = k.has('ArrowRight') || k.has('KeyD') ? 1 : 0;
		const left = k.has('ArrowLeft') || k.has('KeyA') ? 1 : 0;
		const target = clamp(right - left + this.padDpadX, -1, 1);
		this.kbSteer = stepKeyboardSteer(this.kbSteer, target, dt, this.speed, this.slide);

		if (this.touchHeld) this.touchSteer = approach(this.touchSteer, this.touchTarget, 16, dt);
		else this.touchSteer = stepKeyboardSteer(this.touchSteer, 0, dt, this.speed);

		const up = k.has('ArrowUp') || k.has('KeyW') || this.touchGas;
		const down = k.has('ArrowDown') || k.has('KeyS') || this.touchBrake;
		this.gas = stepPedal(this.gas, up, dt);
		this.brk = stepPedal(this.brk, down, dt);

		const o = this.out;
		o.steer = clamp(this.kbSteer + this.touchSteer + this.padSteer, -1, 1);
		o.throttle = Math.max(this.gas, this.padThrottle);
		o.brake = Math.max(this.brk, this.padBrake);
		o.handbrake = k.has('Space') || this.padHandbrake || this.touchHandbrake;
		return o;
	}

	/** Double tampon : le tableau rendu reste valable jusqu'à l'appel suivant. */
	consumeActions(): InputAction[] {
		const q = this.queue;
		this.queue = this.spare;
		this.spare = q;
		this.queue.length = 0;
		return q;
	}

	/** Tout relâcher (perte de focus, pause, changement de mode). Les actions en file sont gardées. */
	release(): void {
		this.keys.clear();
		this.touchHeld = false;
		this.touchGas = false;
		this.touchBrake = false;
		this.touchHandbrake = false;
		this.padDpadX = 0;
	}

	/** Remise à zéro complète des rampes (reprise après une pause). */
	resetRamps(): void {
		this.kbSteer = 0;
		this.touchSteer = 0;
		this.gas = 0;
		this.brk = 0;
	}
}
