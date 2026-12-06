/**
 * Every browser-storage key the app uses, in one place.
 *
 * f12.suns.red now serves several projects from the same origin, so each key carries the
 * project slug (`win7.`) — see CONTRACT.md at the repo root.
 *
 * The pre-/win7/ keys (`f12-theme`, `locale`, …) are migrated by the inline script in
 * `src/app.html`: it runs before any module, so before both the stores and the first paint.
 * It holds its own copy of the key names — keep the two in step.
 */
export const STORAGE_KEYS = {
	theme: 'win7.theme',
	locale: 'win7.locale',
	wallpaper: 'win7.wallpaper',
	windows: 'win7.windows',
	firstRunDone: 'win7.first-run-done'
} as const;
