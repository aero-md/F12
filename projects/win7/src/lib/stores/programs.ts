import type { Component } from 'svelte';
import type { AppWindow } from './windows.svelte';

/**
 * Static definition of a program: how it looks, how its window behaves, and what to render
 * inside it. This is the single source of truth — adding a program means adding one entry
 * here, nothing else. `windows.svelte.ts` owns the mutable *state* of each window; this file
 * owns its *identity*.
 */
export interface ProgramDef {
	id: string;
	/** Key used to resolve the themed icon via themeState.icon(iconKey) */
	iconKey: string;
	/** i18n key for the title — resolved at render time, so it follows the active locale */
	titleKey: string;
	/** Whether the window is visible at first launch (no saved state) */
	startVisible: boolean;
	/** Whether this program appears in the Start Menu */
	inStartMenu: boolean;
	/** Whether the window can be maximized */
	maximizable: boolean;
	/** Whether the window can be closed (and disappears from the taskbar) */
	closable: boolean;
	/** Window contents, imported lazily so each program is its own chunk */
	load: () => Promise<{ default: Component }>;
}

export const programs: ProgramDef[] = [
	{
		// Shown once, on the very first visit, to pick a theme. Never in the Start Menu.
		id: 'welcome',
		iconKey: 'wallpaper',
		titleKey: 'welcome.title',
		startVisible: false, inStartMenu: false, maximizable: false, closable: true,
		load: () => import('$lib/components/Welcome/WelcomeDialog.svelte')
	},
	{
		id: 'home',
		iconKey: 'about',
		titleKey: 'nav.about',
		startVisible: false, inStartMenu: false, maximizable: false, closable: true,
		load: () => import('$lib/components/About/About.svelte')
	},
	{
		id: 'hybrid-diagrams',
		iconKey: 'gears',
		titleKey: 'nav.hybridDiagrams',
		startVisible: true, inStartMenu: true, maximizable: true, closable: true,
		load: () => import('$lib/components/HybridDiagrams/MechanicalDiagrams.svelte')
	},
	{
		id: 'converters',
		iconKey: 'converters',
		titleKey: 'nav.converters',
		startVisible: true, inStartMenu: true, maximizable: false, closable: true,
		load: () => import('$lib/components/Converters/ConvertersPanel.svelte')
	},
	{
		id: 'game-of-life',
		iconKey: 'gameOfLife',
		titleKey: 'nav.gameOfLife',
		startVisible: true, inStartMenu: true, maximizable: true, closable: true,
		load: () => import('$lib/components/GameOfLife/GameOfLife.svelte')
	},
	{
		id: 'image-convert',
		iconKey: 'imageConvert',
		titleKey: 'nav.imgConvert',
		startVisible: true, inStartMenu: true, maximizable: false, closable: true,
		load: () => import('$lib/components/Converters/ImageConvertPanel.svelte')
	},
	{
		id: 'control-panel',
		iconKey: 'controlPanel',
		titleKey: 'nav.controlPanel',
		startVisible: false, inStartMenu: true, maximizable: false, closable: true,
		load: () => import('$lib/components/ControlPanel/ControlPanel.svelte')
	},
	{
		id: 'personalization',
		iconKey: 'wallpaper',
		titleKey: 'nav.personalization',
		startVisible: false, inStartMenu: false, maximizable: false, closable: true,
		load: () => import('$lib/components/Personalization/Personalization.svelte')
	},
	{
		id: 'minesweeper',
		iconKey: 'minesweeper',
		titleKey: 'startMenu.minesweeper',
		startVisible: false, inStartMenu: true, maximizable: false, closable: true,
		load: () => import('$lib/components/Minesweeper/Minesweeper.svelte')
	},
	{
		id: 'tetris',
		iconKey: 'tetris',
		titleKey: 'startMenu.tetris',
		startVisible: false, inStartMenu: true, maximizable: false, closable: true,
		load: () => import('$lib/components/Tetris/Tetris.svelte')
	},
	{
		id: 'pokemon-quiz',
		iconKey: 'pokemonQuiz',
		titleKey: 'startMenu.pokemonQuiz',
		startVisible: false, inStartMenu: true, maximizable: false, closable: true,
		load: () => import('$lib/components/PokemonQuiz/PokemonQuiz.svelte')
	}
];

const byId = new Map(programs.map((p) => [p.id, p]));

export function programById(id: string): ProgramDef | undefined {
	return byId.get(id);
}

/**
 * Everything the user can launch. Mobile has no Start Menu, so its menu lists all of these —
 * anything left out would simply be unreachable on a phone.
 * `welcome` is excluded: it is shown once, by the app, never launched by hand.
 */
export const launchablePrograms = programs.filter((p) => p.id !== 'welcome');

/** Build the initial window state from the program definitions */
export function buildWindows(): AppWindow[] {
	return programs.map((p) => ({
		id: p.id,
		status: p.startVisible ? 'open' : 'closed',
		maximizable: p.maximizable,
		closable: p.closable,
		x: 0,
		y: 0,
		zIndex: 10,
		prevX: 0,
		prevY: 0
	}));
}
