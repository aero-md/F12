// Panneau de réglage en direct (curseurs), activé par `?tune`. Zone du chef.
//
// Une zone y déclare ses constantes de réglage :
//   registerTune('Voiture · Civic', PARAMS, { grip: [0.5, 3, 0.01], abs: true });
// L'objet est modifié EN PLACE : le code doit relire ses constantes à chaque usage (pas de copie figée
// au démarrage). `onChange` (optionnel) sert à recalculer ce qui en dérive.
//
// Sans `?tune` : aucun coût (rien n'est chargé, registerTune ne fait rien).
// Le bouton « Copier les valeurs » met tout le panneau en JSON dans le presse-papiers : c'est ce que
// le joueur renvoie pour figer un réglage dans le code.
import type GUI from 'three/addons/libs/lil-gui.module.min.js';

/** [min, max, pas] pour un nombre ; `true` pour une case à cocher. */
export type TuneRange = readonly [min: number, max: number, step?: number];
export type TuneSpec<T> = { [K in keyof T]?: T[K] extends number ? TuneRange : T[K] extends boolean ? true : never };

export const tuneEnabled = typeof location !== 'undefined' && new URLSearchParams(location.search).has('tune');

interface Entry {
	folder: string;
	target: Record<string, unknown>;
	spec: Record<string, TuneRange | true>;
	onChange?: () => void;
}

const entries: Entry[] = [];
let gui: GUI | null = null;
const folders = new Map<string, GUI>();

function folderFor(path: string): GUI {
	// « Voiture · Civic » → dossier « Voiture » > sous-dossier « Civic »
	let parent = gui as GUI;
	let key = '';
	for (const part of path.split('·').map((p) => p.trim())) {
		key = key ? `${key}·${part}` : part;
		let f = folders.get(key);
		if (!f) {
			f = parent.addFolder(part);
			f.close();
			folders.set(key, f);
		}
		parent = f;
	}
	return parent;
}

function mount(e: Entry) {
	const f = folderFor(e.folder);
	// Les types de lil-gui ne savent pas typer des clés dynamiques : signature explicite.
	type AddFn = (obj: object, prop: string, min?: number, max?: number, step?: number) => ReturnType<GUI['add']>;
	const add = f.add.bind(f) as unknown as AddFn;
	for (const [key, range] of Object.entries(e.spec)) {
		if (!(key in e.target)) continue;
		const c = range === true ? add(e.target, key) : add(e.target, key, range[0], range[1], range[2]);
		if (e.onChange) c.onChange(e.onChange);
	}
}

function snapshot(): Record<string, Record<string, unknown>> {
	const out: Record<string, Record<string, unknown>> = {};
	for (const e of entries) {
		const vals: Record<string, unknown> = (out[e.folder] ??= {});
		for (const key of Object.keys(e.spec)) vals[key] = e.target[key];
	}
	return out;
}

async function boot() {
	const { default: Gui } = await import('three/addons/libs/lil-gui.module.min.js');
	gui = new Gui({ title: 'Réglages · ?tune' });
	gui.domElement.style.zIndex = '1000';
	const actions = {
		copier: () => {
			const json = JSON.stringify(snapshot(), null, 2);
			navigator.clipboard?.writeText(json).catch(() => console.info(json));
			console.info('[nightroad] réglages copiés :\n' + json);
		},
		réinitialiser: () => gui?.reset(),
	};
	gui.add(actions, 'copier').name('Copier les valeurs (JSON)');
	gui.add(actions, 'réinitialiser').name('Tout réinitialiser');
	// Les touches tapées dans un champ du panneau ne doivent pas piloter la voiture.
	gui.domElement.addEventListener('keydown', (ev) => ev.stopPropagation());
	for (const e of entries) mount(e);
}

if (tuneEnabled) void boot();

export function registerTune<T extends object>(folder: string, target: T, spec: TuneSpec<T>, onChange?: () => void): void {
	if (!tuneEnabled) return;
	const e: Entry = {
		folder,
		target: target as Record<string, unknown>,
		spec: spec as Record<string, TuneRange | true>,
		onChange,
	};
	entries.push(e);
	if (gui) mount(e);
}
