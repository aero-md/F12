// Commandes tactiles : barre de braquage à gauche, pédales à droite, petits boutons en haut.
// Visibles seulement en mode tactile (classe .nr-touchmode sur la racine), une fois la partie lancée.
import type { InputAction } from '../core/types';
import { h, ICONS, q } from './dom';
import type { Controls } from './input';
import { padToSteer } from './steering';
import { S } from './strings';

export interface TouchHooks {
	pause(): void;
	action(a: InputAction): void;
}

export interface TouchControls {
	readonly el: HTMLElement;
	/** Met à jour le curseur du volant (appelé à chaque frame). */
	update(): void;
	release(): void;
	dispose(): void;
}

type Pedal = 'touchGas' | 'touchBrake' | 'touchHandbrake';

/** Diamètre du curseur de volant, px (voir .nr-steer-knob dans ui.css). */
const KNOB = 44;

/** Capture du pointeur : le doigt peut glisser hors de la commande sans la relâcher. */
function capture(el: HTMLElement, id: number): void {
	try {
		el.setPointerCapture(id);
	} catch {
		/* pointeur déjà levé : la commande se relâchera sur pointerup/cancel */
	}
}

export function createTouch(root: HTMLElement, c: Controls, hooks: TouchHooks): TouchControls {
	const el = h('div', 'nr-touch');
	el.innerHTML = `
		<div class="nr-touch-top">
			<button type="button" class="nr-tbtn" data-t="pause" aria-label="${S.touchPause}">${ICONS.pause}</button>
			<span class="nr-touch-gap"></span>
			<button type="button" class="nr-tbtn" data-t="reset" aria-label="${S.touchReset}">${ICONS.reset}</button>
			<button type="button" class="nr-tbtn" data-t="camera" aria-label="${S.touchCamera}">${ICONS.camera}</button>
			<button type="button" class="nr-tbtn" data-t="beam" aria-label="${S.touchBeam}">${ICONS.beam}</button>
		</div>
		<div class="nr-steer" role="slider" aria-label="${S.touchSteer}" aria-valuemin="-1" aria-valuemax="1">
			<div class="nr-steer-rail"><i></i><i></i><i></i></div>
			<div class="nr-steer-wrap"><div class="nr-steer-knob"></div></div>
		</div>
		<div class="nr-pedals">
			<div class="nr-pedal nr-pedal-hb" data-p="touchHandbrake">${S.touchHandbrake}</div>
			<div class="nr-pedal nr-pedal-brake" data-p="touchBrake">${S.touchBrake}</div>
			<div class="nr-pedal nr-pedal-gas" data-p="touchGas">${S.touchGas}</div>
		</div>`;
	root.append(el);

	const steer = q(el, '.nr-steer');
	const wrap = q(el, '.nr-steer-wrap');

	/* Braquage : position absolue du doigt dans la barre. */
	let steerId = -1;
	let left = 0;
	let width = 1;
	const steerAt = (x: number) => {
		c.touchTarget = padToSteer(x, left, width);
	};
	steer.addEventListener('pointerdown', (e) => {
		e.preventDefault();
		if (steerId !== -1) return;
		steerId = e.pointerId;
		// La course utile est celle du rail (marges de la demi-largeur du curseur).
		const r = steer.getBoundingClientRect();
		left = r.left + KNOB / 2;
		width = r.width - KNOB;
		c.touchHeld = true;
		steerAt(e.clientX);
		steer.classList.add('nr-on');
		capture(steer, e.pointerId);
	});
	steer.addEventListener('pointermove', (e) => {
		if (e.pointerId === steerId) steerAt(e.clientX);
	});
	const steerEnd = (e: PointerEvent) => {
		if (e.pointerId !== steerId) return;
		steerId = -1;
		c.touchHeld = false;
		c.touchTarget = 0;
		steer.classList.remove('nr-on');
	};
	steer.addEventListener('pointerup', steerEnd);
	steer.addEventListener('pointercancel', steerEnd);
	steer.addEventListener('lostpointercapture', steerEnd);

	/* Pédales : enfoncées tant que le doigt reste posé, même s'il glisse un peu. */
	const pedals = el.querySelectorAll<HTMLElement>('.nr-pedal');
	const pedalIds: number[] = [];
	pedals.forEach((p, i) => {
		const key = p.dataset.p as Pedal;
		pedalIds[i] = -1;
		p.addEventListener('pointerdown', (e) => {
			e.preventDefault();
			pedalIds[i] = e.pointerId;
			c[key] = true;
			p.classList.add('nr-on');
			capture(p, e.pointerId);
		});
		const end = (e: PointerEvent) => {
			if (e.pointerId !== pedalIds[i]) return;
			pedalIds[i] = -1;
			c[key] = false;
			p.classList.remove('nr-on');
		};
		p.addEventListener('pointerup', end);
		p.addEventListener('pointercancel', end);
		p.addEventListener('lostpointercapture', end);
		p.addEventListener('contextmenu', (e) => e.preventDefault());
	});

	/* Boutons ponctuels. */
	el.querySelector('.nr-touch-top')!.addEventListener('click', (e) => {
		const t = (e.target as HTMLElement).closest<HTMLElement>('[data-t]')?.dataset.t;
		if (t === 'pause') hooks.pause();
		else if (t === 'beam') hooks.action('toggleHighBeam');
		else if (t === 'camera') hooks.action('toggleCamera');
		else if (t === 'reset') hooks.action('resetCar');
	});

	let shown = NaN;
	return {
		el,
		update() {
			const v = c.touchSteerValue;
			if (Math.abs(v - shown) < 0.004) return;
			shown = v;
			wrap.style.transform = `translateX(${(v * 50).toFixed(2)}%)`;
		},
		release() {
			steerId = -1;
			steer.classList.remove('nr-on');
			for (let i = 0; i < pedals.length; i++) {
				pedalIds[i] = -1;
				pedals[i].classList.remove('nr-on');
			}
		},
		dispose() {
			el.remove();
		},
	};
}
