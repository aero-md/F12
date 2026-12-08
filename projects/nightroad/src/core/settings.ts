// Réglages joueur, persistés. Zone du chef. L'UI les modifie via settings.set(),
// main.ts s'abonne et répercute sur les modules (qualité, volume, caméra).
import { CAR_MODEL_IDS } from './cars';
import type { CameraMode, CarModelId, Quality } from './types';

export interface Settings {
	/** Voiture choisie (core/cars.ts). */
	car: CarModelId;
	quality: Quality;
	/** 0..1 */
	volume: number;
	muted: boolean;
	units: 'kmh' | 'mph';
	camera: CameraMode;
	hud: boolean;
	/** Effets de vitesse de la caméra (FOV, secousses). */
	speedFx: boolean;
}

/** Clé préfixée par le slug : toutes les pages de f12.suns.red partagent l'origine. */
export const SETTINGS_KEY = 'nightroad.settings';

const coarse = typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches;

export const DEFAULT_SETTINGS: Readonly<Settings> = Object.freeze({
	car: 'civic',
	quality: coarse ? 'low' : 'medium',
	volume: 0.8,
	muted: false,
	units: 'kmh',
	camera: 'chase',
	hud: true,
	speedFx: true,
});

const QUALITIES: readonly Quality[] = ['low', 'medium', 'high'];
const CAMERAS: readonly CameraMode[] = ['chase', 'bumper'];

function sanitize(raw: unknown): Settings {
	const r = (raw && typeof raw === 'object' ? raw : {}) as Partial<Record<keyof Settings, unknown>>;
	const d = DEFAULT_SETTINGS;
	const volume = typeof r.volume === 'number' && Number.isFinite(r.volume) ? Math.min(1, Math.max(0, r.volume)) : d.volume;
	return {
		car: CAR_MODEL_IDS.includes(r.car as CarModelId) ? (r.car as CarModelId) : d.car,
		quality: QUALITIES.includes(r.quality as Quality) ? (r.quality as Quality) : d.quality,
		volume,
		muted: typeof r.muted === 'boolean' ? r.muted : d.muted,
		units: r.units === 'mph' || r.units === 'kmh' ? r.units : d.units,
		camera: CAMERAS.includes(r.camera as CameraMode) ? (r.camera as CameraMode) : d.camera,
		hud: typeof r.hud === 'boolean' ? r.hud : d.hud,
		speedFx: typeof r.speedFx === 'boolean' ? r.speedFx : d.speedFx,
	};
}

function load(): Settings {
	try {
		const txt = localStorage.getItem(SETTINGS_KEY);
		return sanitize(txt ? JSON.parse(txt) : null);
	} catch {
		return sanitize(null);
	}
}

type Listener = (next: Readonly<Settings>, prev: Readonly<Settings>) => void;

let current: Readonly<Settings> = Object.freeze(load());
const listeners = new Set<Listener>();

export const settings = {
	get(): Readonly<Settings> {
		return current;
	},
	set(patch: Partial<Settings>): void {
		const prev = current;
		current = Object.freeze(sanitize({ ...prev, ...patch }));
		try {
			localStorage.setItem(SETTINGS_KEY, JSON.stringify(current));
		} catch {
			/* stockage indisponible : réglages valables pour la session */
		}
		for (const fn of listeners) fn(current, prev);
	},
	/** Rend la fonction de désabonnement. */
	subscribe(fn: Listener): () => void {
		listeners.add(fn);
		return () => listeners.delete(fn);
	},
};
