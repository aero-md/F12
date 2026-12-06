import { buildWindows } from './programs';
import { STORAGE_KEYS } from '$lib/storage';

/**
 * A window is in exactly one state at a time. The previous model kept three independent
 * booleans (`visible` / `running` / `maximized`) that every method had to set by hand, which
 * is how a window could end up "visible but not mounted" — a blank screen.
 *
 * - `closed`    — not running: absent from the taskbar
 * - `minimized` — running, in the taskbar, not on screen
 * - `open`      — on screen, at (x, y)
 * - `maximized` — on screen, filling the desktop
 */
export type WindowStatus = 'closed' | 'minimized' | 'open' | 'maximized';

export interface AppWindow {
	id: string;
	status: WindowStatus;
	/** Whether the window can be maximized on desktop */
	maximizable: boolean;
	/** Whether the window can be closed (removed from the taskbar) */
	closable: boolean;
	x: number;
	y: number;
	zIndex: number;
	/** Pre-maximize position, for restore */
	prevX: number;
	prevY: number;
}

/** On screen right now */
export function isShown(w: AppWindow): boolean {
	return w.status === 'open' || w.status === 'maximized';
}

/** Running — i.e. earns a taskbar button */
export function isRunning(w: AppWindow): boolean {
	return w.status !== 'closed';
}

const MOBILE_BREAKPOINT = 768;
const STORAGE_KEY = STORAGE_KEYS.windows;
/** Bump when the persisted shape changes; anything else is discarded rather than migrated. */
const SCHEMA_VERSION = 2;

let nextZ = 10;
let saveTimer: ReturnType<typeof setTimeout> | null = null;

/**
 * Taskbar height, read from the CSS variable so the value lives in exactly one place
 * (`theme-vars.css`) and follows the active theme. Falls back to the win95 value.
 */
export function taskbarHeight(): number {
	if (typeof document === 'undefined') return 32;
	const raw = getComputedStyle(document.documentElement).getPropertyValue('--taskbar-height');
	const px = parseFloat(raw);
	return Number.isFinite(px) ? px : 32;
}

/** Usable desktop area (viewport minus taskbar) */
function desktopSize() {
	return { w: window.innerWidth, h: window.innerHeight - taskbarHeight() };
}

/**
 * A spawn point for a window whose size we don't know yet — they size to their content, so
 * the guess below is only used to keep the *top-left* corner inside a sane band. Capped at
 * 55% of the desktop so a large window still lands mostly on screen.
 */
function randomPos(maxW: number, maxH: number) {
	const bandW = Math.max(0, Math.min(maxW - 120, maxW * 0.55));
	const bandH = Math.max(0, Math.min(maxH - 120, maxH * 0.55));
	return {
		x: Math.floor(Math.random() * bandW),
		y: Math.floor(Math.random() * bandH)
	};
}

/* ── Persistence ───────────────────────────────────────────────── */

interface PersistedWindow {
	id: string;
	status: WindowStatus;
	x: number;
	y: number;
	prevX: number;
	prevY: number;
}

function isPersistedWindow(v: unknown): v is PersistedWindow {
	if (typeof v !== 'object' || v === null) return false;
	const w = v as Record<string, unknown>;
	return (
		typeof w.id === 'string' &&
		['closed', 'minimized', 'open', 'maximized'].includes(w.status as string) &&
		typeof w.x === 'number' &&
		typeof w.y === 'number'
	);
}

function load(): PersistedWindow[] | null {
	try {
		const raw = localStorage.getItem(STORAGE_KEY);
		if (!raw) return null;
		const parsed: unknown = JSON.parse(raw);
		if (
			typeof parsed !== 'object' ||
			parsed === null ||
			(parsed as { v?: unknown }).v !== SCHEMA_VERSION
		) {
			// Different (or pre-versioning) schema — drop it rather than guess
			localStorage.removeItem(STORAGE_KEY);
			return null;
		}
		const windows = (parsed as { windows?: unknown }).windows;
		return Array.isArray(windows) ? windows.filter(isPersistedWindow) : null;
	} catch {
		try {
			localStorage.removeItem(STORAGE_KEY);
		} catch {
			/* storage unavailable — nothing to clean up */
		}
		return null;
	}
}

function save(windows: AppWindow[]) {
	try {
		const payload = {
			v: SCHEMA_VERSION,
			windows: windows.map(({ id, status, x, y, prevX, prevY }) => ({
				id, status, x, y, prevX, prevY
			}))
		};
		localStorage.setItem(STORAGE_KEY, JSON.stringify(payload));
	} catch {
		/* quota or private mode: losing the layout is not worth breaking over */
	}
}

function createWindowsState() {
	let windows = $state<AppWindow[]>(buildWindows());
	let focusedId = $state<string | null>(null);
	let mobile = $state(false);
	let initialised = false;

	/** Windows minimised by the last "show desktop" click, for the restore toggle */
	let showDesktopStash: string[] = [];

	function find(id: string) {
		return windows.find((w) => w.id === id);
	}

	/** Positions are meaningless on mobile, so a phone visit never overwrites the desktop layout */
	function scheduleSave() {
		if (mobile) return;
		if (saveTimer !== null) clearTimeout(saveTimer);
		saveTimer = setTimeout(() => save(windows), 800);
	}

	/**
	 * Bring a window to the front. `nextZ` only ever grows, so once in a while we renormalise
	 * the whole stack back to a small range — it keeps the numbers readable in devtools and
	 * removes any (very theoretical) ceiling.
	 */
	function raise(w: AppWindow) {
		if (nextZ > 10_000) {
			const ordered = [...windows].sort((a, b) => a.zIndex - b.zIndex);
			nextZ = 10;
			for (const win of ordered) win.zIndex = nextZ++;
		}
		w.zIndex = nextZ++;
		focusedId = w.id;
	}

	/* ── The single transition ──────────────────────────────────── */

	/**
	 * Move one window to a new status. Every public method goes through here, so the
	 * bookkeeping (z-order, focus, restore position, persistence) exists in one place only.
	 */
	function setStatus(w: AppWindow, next: WindowStatus) {
		if (next === 'closed' && !w.closable) return;
		if (next === 'maximized' && !w.maximizable) next = 'open';

		const was = w.status;

		if (next === 'maximized' && was !== 'maximized') {
			w.prevX = w.x;
			w.prevY = w.y;
			w.x = 0;
			w.y = 0;
		} else if (was === 'maximized' && next === 'open') {
			w.x = w.prevX;
			w.y = w.prevY;
		}

		w.status = next;

		if (isShown(w)) {
			raise(w);
		} else if (focusedId === w.id) {
			focusedId = null;
		}

		scheduleSave();
	}

	/* ── Layouts ────────────────────────────────────────────────── */

	/**
	 * Mobile shows exactly one window, always maximized. Applied on start *and* whenever the
	 * media query flips, so rotating a tablet across the breakpoint doesn't leave a pile of
	 * overlapping full-screen windows behind.
	 */
	function applyMobileLayout(preferredId?: string) {
		const target =
			find(preferredId ?? '') ??
			windows.find((w) => isShown(w)) ??
			windows.find((w) => w.id === 'hybrid-diagrams') ??
			windows[0];

		for (const w of windows) {
			if (w === target) continue;
			// Keep whatever is running in the taskbar; just take it off screen
			w.status = isRunning(w) ? 'minimized' : 'closed';
		}
		if (target) {
			target.status = 'maximized';
			target.x = 0;
			target.y = 0;
			raise(target);
		}
	}

	/** Desktop: nothing is forced — just make sure maximized windows sit at the origin. */
	function applyDesktopLayout() {
		for (const w of windows) {
			if (w.status === 'maximized') {
				w.x = 0;
				w.y = 0;
			}
		}
		clampIntoView();
	}

	/**
	 * On mobile there is no desktop to fall back to, so leaving the last window shows another
	 * one rather than an empty screen.
	 */
	function fallbackToShownWindow() {
		if (windows.some(isShown)) return;
		const next = windows.find((w) => w.id === 'home') ?? windows.find(isRunning) ?? windows[0];
		if (!next) return;
		next.status = 'maximized';
		next.x = 0;
		next.y = 0;
		raise(next);
	}

	function clampIntoView() {
		const { w: dw, h: dh } = desktopSize();
		for (const w of windows) {
			if (w.status === 'maximized') continue;
			// Keep at least 40px of titlebar reachable horizontally, and the whole bar vertically
			w.x = Math.max(-200, Math.min(w.x, dw - 40));
			w.y = Math.max(0, Math.min(w.y, dh - 22));
		}
	}

	return {
		get windows() {
			return windows;
		},

		get isMobile() {
			return mobile;
		},

		get focusedId() {
			return focusedId;
		},

		/** Windows that earn a taskbar button */
		get running() {
			return windows.filter(isRunning);
		},

		/** Call once on mount — media query, restored layout, resize clamping */
		init() {
			// The store is a module singleton, so a second init() (dev HMR, a remount) would
			// stack another set of listeners on top of the first.
			if (initialised) return;
			initialised = true;

			const mql = window.matchMedia(`(max-width: ${MOBILE_BREAKPOINT}px)`);
			mobile = mql.matches;

			// Restore the saved desktop arrangement (positions and what was open)
			const saved = load();
			const { w: dw, h: dh } = desktopSize();
			for (const w of windows) {
				const s = saved?.find((d) => d.id === w.id);
				if (s) {
					w.status = s.status === 'maximized' && !w.maximizable ? 'open' : s.status;
					w.x = s.x;
					w.y = s.y;
					w.prevX = s.prevX ?? s.x;
					w.prevY = s.prevY ?? s.y;
				} else {
					const p = randomPos(dw, dh);
					w.x = p.x;
					w.y = p.y;
				}
				w.zIndex = nextZ++;
			}

			if (mobile) applyMobileLayout();
			else applyDesktopLayout();

			// Re-apply the layout when crossing the breakpoint, not only on first load
			mql.addEventListener('change', (e) => {
				mobile = e.matches;
				if (mobile) applyMobileLayout();
				else applyDesktopLayout();
			});

			let resizeTimer: ReturnType<typeof setTimeout>;
			window.addEventListener('resize', () => {
				clearTimeout(resizeTimer);
				resizeTimer = setTimeout(() => {
					if (!mobile) clampIntoView();
				}, 300);
			});
		},

		bringToFront(id: string) {
			const w = find(id);
			if (w && isShown(w)) raise(w);
		},

		unfocusAll() {
			focusedId = null;
		},

		move(id: string, x: number, y: number) {
			const w = find(id);
			if (!w) return;
			w.x = x;
			w.y = y;
			scheduleSave();
		},

		toggleMaximize(id: string) {
			const w = find(id);
			if (!w || !w.maximizable) return;
			setStatus(w, w.status === 'maximized' ? 'open' : 'maximized');
		},

		/** Launch a program, or focus it if it is already running */
		open(id: string, opts: { center?: boolean; width?: number; height?: number } = {}) {
			const w = find(id);
			if (!w) return;

			if (mobile) {
				applyMobileLayout(id);
				scheduleSave();
				return;
			}

			if (!isShown(w)) {
				const { w: dw, h: dh } = desktopSize();
				const p = opts.center
					? {
							x: Math.max(0, Math.round((dw - (opts.width ?? 520)) / 2)),
							y: Math.max(0, Math.round((dh - (opts.height ?? 380)) / 2))
						}
					: w.status === 'minimized'
						? { x: w.x, y: w.y } // reopening keeps where it was
						: randomPos(dw, dh);
				w.x = p.x;
				w.y = p.y;
			}
			setStatus(w, 'open');
		},

		/** Taskbar button: show if hidden, minimise if it is the focused window */
		toggle(id: string) {
			const w = find(id);
			if (!w) return;

			if (mobile) {
				applyMobileLayout(id);
				scheduleSave();
				return;
			}

			if (!isShown(w)) {
				setStatus(w, 'open');
			} else if (focusedId === w.id) {
				setStatus(w, 'minimized');
			} else {
				raise(w);
			}
		},

		/** Minimise (the titlebar's — button) */
		hide(id: string) {
			const w = find(id);
			if (!w) return;
			setStatus(w, 'minimized');
			if (mobile) fallbackToShownWindow();
		},

		/** Quit (the titlebar's × button) — leaves the taskbar */
		close(id: string) {
			const w = find(id);
			if (!w) return;
			setStatus(w, 'closed');
			if (mobile) fallbackToShownWindow();
		},

		isShown(id: string): boolean {
			const w = find(id);
			return w ? isShown(w) : false;
		},

		/**
		 * "Show desktop": minimise everything, or restore what the previous click minimised.
		 * Desktop only — on mobile there is nothing underneath to reveal.
		 */
		showDesktop() {
			if (mobile) return;
			const shown = windows.filter(isShown);
			if (shown.length > 0) {
				showDesktopStash = shown.map((w) => w.id);
				for (const w of shown) w.status = 'minimized';
				focusedId = null;
			} else {
				for (const id of showDesktopStash) {
					const w = find(id);
					if (w) setStatus(w, 'open');
				}
				showDesktopStash = [];
			}
			scheduleSave();
		}
	};
}

export const windowsState = createWindowsState();
