// HUD discret : vitesse, rapport, compte-tours fin (zone VTEC, rupteur), distance parcourue.
// Le DOM n'est touché que quand la valeur affichée change.
import type { CarSpecs, CarState, HudInfo } from '../core/types';
import { h, q } from './dom';
import { distanceKey, formatDistance, gearLabel, speedUnit, speedValue, tachMax, type Units } from './format';
import { S } from './strings';

export interface Hud {
	readonly el: HTMLElement;
	update(state: Readonly<CarState>, specs: Readonly<CarSpecs>, info: HudInfo, units: Units): void;
}

const TACH_STEPS = 400;

export function createHud(root: HTMLElement, showFps: boolean): Hud {
	const el = h('div', 'nr-hud');
	el.setAttribute('aria-hidden', 'true');
	el.innerHTML = `
		<div class="nr-hud-main">
			<div class="nr-speed"><span class="nr-speed-v">0</span><span class="nr-speed-u"></span></div>
			<div class="nr-gear">N</div>
		</div>
		<div class="nr-tach">
			<div class="nr-tach-zone nr-tach-vtec"></div>
			<div class="nr-tach-zone nr-tach-red"></div>
			<div class="nr-tach-ticks"></div>
			<div class="nr-tach-bar"><div class="nr-tach-fill"></div></div>
			<div class="nr-tach-wrap"><div class="nr-tach-needle"></div></div>
		</div>
		<div class="nr-hud-foot">
			<span class="nr-vtec">${S.vtec}</span>
			<span class="nr-fps"></span>
			<span class="nr-odo">0 ${S.unitM}</span>
		</div>`;
	root.append(el);

	const speedV = q(el, '.nr-speed-v');
	const speedU = q(el, '.nr-speed-u');
	const gearEl = q(el, '.nr-gear');
	const fill = q(el, '.nr-tach-fill');
	const needle = q(el, '.nr-tach-wrap');
	const zoneVtec = q(el, '.nr-tach-vtec');
	const zoneRed = q(el, '.nr-tach-red');
	const ticks = q(el, '.nr-tach-ticks');
	const odo = q(el, '.nr-odo');
	const fpsEl = q(el, '.nr-fps');
	if (!showFps) fpsEl.remove();

	let lastSpeed = -1;
	let lastUnits: Units | '' = '';
	let lastGear = NaN;
	let lastTach = -1;
	let lastOdo = NaN;
	let lastFps = -1;
	let inVtec = false;
	let atLimit = false;
	let specRed = NaN;
	let specVtec = NaN;
	let max = 9000;

	function layoutTach(specs: Readonly<CarSpecs>) {
		max = tachMax(specs.redlineRpm);
		const pct = (rpm: number) => `${((rpm / max) * 100).toFixed(3)}%`;
		zoneVtec.style.left = pct(specs.vtecRpm);
		zoneVtec.style.width = pct(Math.max(0, specs.redlineRpm - specs.vtecRpm));
		zoneRed.style.left = pct(specs.redlineRpm);
		zoneRed.style.width = pct(max - specs.redlineRpm);
		ticks.textContent = '';
		for (let r = 0; r <= max; r += 500) {
			const t = h('i', r % 1000 === 0 ? 'nr-major' : undefined);
			t.style.left = pct(r);
			ticks.append(t);
		}
		lastTach = -1;
	}

	return {
		el,
		update(s, specs, info, units) {
			if (specs.redlineRpm !== specRed || specs.vtecRpm !== specVtec) {
				specRed = specs.redlineRpm;
				specVtec = specs.vtecRpm;
				layoutTach(specs);
			}

			const v = speedValue(s.speed, units);
			if (v !== lastSpeed) {
				lastSpeed = v;
				speedV.textContent = String(v);
			}
			if (units !== lastUnits) {
				lastUnits = units;
				speedU.textContent = speedUnit(units);
				lastOdo = NaN;
			}
			if (s.gear !== lastGear) {
				lastGear = s.gear;
				gearEl.textContent = gearLabel(s.gear);
				el.classList.toggle('nr-reverse', s.gear < 0);
			}

			const r = Math.min(1, Math.max(0, s.rpm / max));
			const t = Math.round(r * TACH_STEPS);
			if (t !== lastTach) {
				lastTach = t;
				const f = (t / TACH_STEPS).toFixed(4);
				fill.style.transform = `scaleX(${f})`;
				needle.style.transform = `translateX(${(t / TACH_STEPS) * 100}%)`;
			}
			const vtec = s.rpm >= specs.vtecRpm;
			if (vtec !== inVtec) {
				inVtec = vtec;
				el.classList.toggle('nr-in-vtec', vtec);
			}
			const limit = s.rpm >= specs.redlineRpm - 60;
			if (limit !== atLimit) {
				atLimit = limit;
				el.classList.toggle('nr-at-limit', limit);
			}

			const dk = distanceKey(info.odometer, units);
			if (dk !== lastOdo) {
				lastOdo = dk;
				odo.textContent = formatDistance(info.odometer, units);
			}
			if (showFps && info.fps !== lastFps) {
				lastFps = info.fps;
				fpsEl.textContent = `${info.fps} ${S.fps}`;
			}
		},
	};
}
