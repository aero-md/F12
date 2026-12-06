<script lang="ts">
	import { onMount } from 'svelte';
	import { windowsState, isShown } from '$lib/stores/windows.svelte';
	import { programById, launchablePrograms, type ProgramDef } from '$lib/stores/programs';
	import { i18n } from '$lib/stores/i18n.svelte';
	import { themeState } from '$lib/stores/theme.svelte';
	import LanguageSwitcher from './LanguageSwitcher.svelte';
	import { dominantColor } from '$lib/utils/dominantColor';

	let { startMenuOpen = $bindable(false) }: { startMenuOpen?: boolean } = $props();
	let menuOpen = $state(false);
	let isMobile = $derived(windowsState.isMobile);
	let now = $state(new Date());
	let trayOpen = $state(false);

	onMount(() => {
		// Tick on the minute boundary rather than every second — the clock only shows minutes.
		let timer: ReturnType<typeof setTimeout>;
		function schedule() {
			const ms = 60_000 - (Date.now() % 60_000);
			timer = setTimeout(() => {
				now = new Date();
				schedule();
			}, ms);
		}
		schedule();
		return () => clearTimeout(timer);
	});

	let localeTag = $derived(i18n.locale === 'fr' ? 'fr-FR' : 'en-GB');
	let clockTime = $derived(
		now.toLocaleTimeString(localeTag, { hour: '2-digit', minute: '2-digit' })
	);
	let clockDate = $derived(
		now.toLocaleDateString(localeTag, { day: '2-digit', month: '2-digit', year: 'numeric' })
	);
	let clockFullDate = $derived(
		now.toLocaleDateString(localeTag, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })
	);

	function selectWindow(id: string) {
		windowsState.open(id);
		menuOpen = false;
	}

	/**
	 * Win7's hover glow is a radial gradient anchored to the cursor, not to the button centre.
	 * We feed the pointer's X position (as a %) into a CSS variable the gradient reads.
	 */
	function trackGlow(e: PointerEvent) {
		const el = e.currentTarget as HTMLElement;
		const pct = ((e.clientX - el.getBoundingClientRect().left) / el.offsetWidth) * 100;
		el.style.setProperty('--taskbar-item-x', `${pct}%`);
	}

	/** …and its colour comes from the icon itself, as it does on the real Superbar. */
	function tintFromIcon(e: Event) {
		const img = e.currentTarget as HTMLImageElement;
		const btn = img.closest('.task-btn') as HTMLElement | null;
		if (!btn) return;
		const color = dominantColor(img);
		if (color) btn.style.setProperty('--taskbar-item-color', color);
		else btn.style.removeProperty('--taskbar-item-color');
	}

	/**
	 * Windows that earn a taskbar button, joined with their program definition so the icon
	 * and title stay resolved from a single source.
	 */
	let tasks = $derived(
		windowsState.running
			.map((w) => ({ win: w, prog: programById(w.id) }))
			.filter((t): t is { win: typeof t.win; prog: ProgramDef } => t.prog !== undefined)
	);
</script>

<!-- svelte-ignore a11y_no_static_element_interactions -->
<div class="taskbar" class:mobile={isMobile}>
	{#if isMobile}
		<!-- Mobile: hamburger + current window title -->
		<button class="start-btn" onclick={() => menuOpen = !menuOpen}>
			<span class="start-logo">☰</span>
			<span class="start-text">Menu</span>
		</button>

		{#each tasks.filter((t) => isShown(t.win)) as { win, prog } (win.id)}
			<div class="mobile-title">
				<img class="mobile-title-icon" src={themeState.icon(prog.iconKey)} alt="" draggable="false" />
				<span>{i18n.t(prog.titleKey)}</span>
			</div>
		{/each}

		{#if menuOpen}
			<!-- svelte-ignore a11y_no_static_element_interactions -->
			<div class="menu-backdrop" onmousedown={() => menuOpen = false} ontouchstart={() => menuOpen = false}></div>
			<div class="mobile-menu">
				<!--
					Every launchable program, not just the running ones: mobile has no Start
					Menu, so anything missing here cannot be reached at all — which is how the
					theme switcher used to be unreachable on a phone.
				-->
				{#each launchablePrograms as prog (prog.id)}
					<button
						class="menu-item"
						class:active={windowsState.isShown(prog.id)}
						onclick={() => selectWindow(prog.id)}
					>
						<img class="menu-icon" src={themeState.icon(prog.iconKey)} alt="" draggable="false" />
						<span class="menu-label">{i18n.t(prog.titleKey)}</span>
					</button>
				{/each}
			</div>
		{/if}

		<div class="system-tray">
			<LanguageSwitcher />
		</div>
	{:else}
		<!-- Desktop: full taskbar -->
		<button
			class="start-btn"
			class:active={startMenuOpen}
			onclick={() => startMenuOpen = !startMenuOpen}
			aria-label={i18n.t('startMenu.start')}
		>
			{#if themeState.isWin95}
				<img class="start-logo" src={themeState.icon('start', 16)} alt="" draggable="false" />
				<span class="start-text">{i18n.t('startMenu.start')}</span>
			{/if}
		</button>

		<div class="taskbar-divider"></div>

		<div class="task-buttons">
			{#each tasks as { win, prog } (win.id)}
				<button
					class="task-btn"
					class:active={isShown(win)}
					class:focused={isShown(win) && windowsState.focusedId === win.id}
					onclick={() => windowsState.toggle(win.id)}
					onpointermove={trackGlow}
					title={i18n.t(prog.titleKey)}
				>
					<img class="task-icon" src={themeState.icon(prog.iconKey, 32)} alt="" draggable="false" onload={tintFromIcon} />
					<span class="task-label">{i18n.t(prog.titleKey)}</span>
				</button>
			{/each}
		</div>

		<div class="system-tray">
			<div class="tray-divider"></div>

			<!-- Notification area: overflow chevron + status icons -->
			<div class="tray-icons">
				{#if trayOpen}
					<!-- svelte-ignore a11y_no_static_element_interactions -->
					<div class="tray-backdrop" onmousedown={() => trayOpen = false}></div>
					<div class="tray-popup">
						<span class="tray-popup-label">{i18n.t('personalization.theme')}</span>
						<div class="tray-popup-row">
							<button
								class="tray-theme-btn"
								class:selected={themeState.isWin95}
								onclick={() => { themeState.set('win95'); trayOpen = false; }}
							>{i18n.t('personalization.retro')}</button>
							<button
								class="tray-theme-btn"
								class:selected={themeState.isWin7}
								onclick={() => { themeState.set('win7aero'); trayOpen = false; }}
							>{i18n.t('personalization.aero')}</button>
						</div>
					</div>
				{/if}
				<button
					class="tray-btn tray-chevron"
					class:active={trayOpen}
					onclick={(e) => { e.stopPropagation(); trayOpen = !trayOpen; }}
					aria-label={i18n.t('tray.showHidden')}
					title={i18n.t('tray.showHidden')}
				>
					<svg width="9" height="9" viewBox="0 0 9 9" aria-hidden="true">
						<path d="M1.5 5.5 4.5 2.5 7.5 5.5" fill="none" stroke="currentColor" stroke-width="1.2" stroke-linecap="round" stroke-linejoin="round" />
					</svg>
				</button>
				<div class="tray-btn tray-status" title={i18n.t('tray.network')} aria-label={i18n.t('tray.network')}>
					<svg width="14" height="12" viewBox="0 0 14 12" aria-hidden="true">
						<rect x="0" y="8" width="2.5" height="4" fill="currentColor" opacity="0.95" />
						<rect x="3.8" y="5.5" width="2.5" height="6.5" fill="currentColor" opacity="0.95" />
						<rect x="7.6" y="3" width="2.5" height="9" fill="currentColor" opacity="0.45" />
						<rect x="11.4" y="0.5" width="2.5" height="11.5" fill="currentColor" opacity="0.45" />
					</svg>
				</div>
				<div class="tray-btn tray-status" title={i18n.t('tray.volume')} aria-label={i18n.t('tray.volume')}>
					<svg width="14" height="12" viewBox="0 0 14 12" aria-hidden="true">
						<path d="M1 4.5h2.4L6.4 2v8L3.4 7.5H1z" fill="currentColor" />
						<path d="M8.4 3.6a4 4 0 0 1 0 4.8M10.4 2.2a6.5 6.5 0 0 1 0 7.6" fill="none" stroke="currentColor" stroke-width="1.1" stroke-linecap="round" />
					</svg>
				</div>
			</div>

			<LanguageSwitcher />

			<button class="clock" onclick={(e) => e.stopPropagation()} title={clockFullDate}>
				<span class="clock-time">{clockTime}</span>
				<span class="clock-date">{clockDate}</span>
			</button>

			<!-- Show desktop: the sliver at the very end of the bar -->
			<button
				class="show-desktop"
				onclick={() => windowsState.showDesktop()}
				aria-label={i18n.t('taskbar.showDesktop')}
				title={i18n.t('taskbar.showDesktop')}
			></button>
		</div>
	{/if}
</div>

<style>
	.taskbar {
		position: fixed;
		bottom: 0;
		left: 0;
		right: 0;
		height: var(--taskbar-height);
		background: var(--win-taskbar-bg);
		border-top: 2px solid var(--win-border-light);
		display: flex;
		align-items: center;
		padding: 2px 2px;
		gap: 2px;
		z-index: 9999;
		font-family: 'MS Sans Serif', 'Segoe UI', Tahoma, Geneva, Verdana, sans-serif;

		&.mobile {
			/* Redefined locally so descendants (the mobile menu) stay aligned with the bar */
			--taskbar-height: 48px;
			height: var(--taskbar-height);
			padding: 4px 6px;
			gap: 6px;

			.start-btn {
				height: 38px;
				padding: 4px 12px;
				font-size: 13px;
				gap: 6px;
			}

			.start-logo {
				font-size: 18px;
			}

			.system-tray {
				gap: 8px;
				padding: 0 6px;
			}
		}
		/* =================== START BUTTON ==================== */
		.start-btn {
			display: flex;
			align-items: center;
			gap: 3px;
			padding: 2px 6px;
			height: 24px;
			font-weight: bold;
			font-size: 11px;
			flex-shrink: 0;
			background: var(--win-btn-face);
			border: 2px solid;
			border-color: var(--win-border-light) var(--win-border-darkest) var(--win-border-darkest) var(--win-border-light);
			box-shadow: inset 1px 1px 0 var(--win-border-mid), inset -1px -1px 0 var(--win-border-dark);
			cursor: pointer;
			color: #000;
	
			&.active {
				border-color: var(--win-border-darkest) var(--win-border-light) var(--win-border-light) var(--win-border-darkest);
				box-shadow: inset 1px 1px 0 var(--win-border-dark), inset -1px -1px 0 var(--win-border-mid);
			}
	
			img.start-logo {
				width: 16px;
				height: 16px;
				image-rendering: pixelated;
			}
	
			.start-logo {
				line-height: 1;
			}
	
			.start-text {
				font-size: 11px;
				font-weight: bold;
			}
		}
	
		/* =================== TASK AREA ======================== */
		.taskbar-divider {
			width: 2px;
			height: 22px;
			margin: 0 1px;
			border-left: 1px solid var(--win-border-dark);
			border-right: 1px solid var(--win-border-light);
		}
	
		.task-buttons {
			display: flex;
			flex: 1;
			gap: 2px;
			overflow: hidden;
			min-width: 0;
		}
	
		.task-btn {
			display: flex;
			align-items: center;
			gap: 3px;
			height: 24px;
			min-width: 80px;
			max-width: 160px;
			padding: 2px 6px;
			background: var(--win-btn-face);
			border: 2px solid;
			border-color: var(--win-border-light) var(--win-border-darkest) var(--win-border-darkest) var(--win-border-light);
			box-shadow: inset 1px 1px 0 var(--win-border-mid), inset -1px -1px 0 var(--win-border-dark);
			cursor: pointer;
			font-family: 'MS Sans Serif', 'Segoe UI', Tahoma, Geneva, Verdana, sans-serif;
			font-size: 11px;
			color: #000000;
			overflow: hidden;
			white-space: nowrap;
			text-overflow: ellipsis;
			flex-shrink: 1;
	
			&.active {
				border-color: var(--win-border-darkest) var(--win-border-light) var(--win-border-light) var(--win-border-darkest);
				box-shadow: inset 1px 1px 0 var(--win-border-dark), inset -1px -1px 0 var(--win-border-mid);
				font-weight: bold;
				background-image: url("data:image/svg+xml,%3Csvg width='2' height='2' xmlns='http://www.w3.org/2000/svg'%3E%3Crect x='0' y='0' width='1' height='1' fill='%23c0c0c0'/%3E%3Crect x='1' y='1' width='1' height='1' fill='%23c0c0c0'/%3E%3Crect x='1' y='0' width='1' height='1' fill='%23ffffff'/%3E%3Crect x='0' y='1' width='1' height='1' fill='%23ffffff'/%3E%3C/svg%3E");
				background-size: 2px 2px;
			}
	
			.task-icon {
				width: 16px;
				height: 16px;
				flex-shrink: 0;
				image-rendering: pixelated;
			}
	
			.task-label {
				overflow: hidden;
				text-overflow: ellipsis;
				white-space: nowrap;
			}
	
		}
	
		/* =================== SYSTEM TRAY ===================== */
		.system-tray {
			display: flex;
			align-items: center;
			gap: 4px;
			margin-left: auto;
			flex-shrink: 0;
			padding: 0 4px;
		}
	
		.tray-divider {
			width: 2px;
			height: 22px;
			border-left: 1px solid var(--win-border-dark);
			border-right: 1px solid var(--win-border-light);
		}
	
		.clock {
			font-size: 11px;
			font-family: 'MS Sans Serif', 'Segoe UI', Tahoma, Geneva, Verdana, sans-serif;
			display: flex;
			flex-direction: column;
			align-items: center;
			justify-content: center;
			padding: 2px 8px;
			background: transparent;
			color: inherit;
			cursor: default;
			border: 1px solid;
			border-color: var(--win-border-dark) var(--win-border-light) var(--win-border-light) var(--win-border-dark);
			box-shadow: inset 1px 1px 0 var(--win-border-darkest);
			white-space: nowrap;
			line-height: 1.65;

			/* Win95's tray clock is time-only; the date lives in its tooltip */
			.clock-date {
				display: none;
			}
		}

		/* =============== NOTIFICATION AREA =================== */
		.tray-icons {
			display: flex;
			align-items: center;
			gap: 2px;
			position: relative;
		}

		.tray-btn {
			display: flex;
			align-items: center;
			justify-content: center;
			width: 18px;
			height: 18px;
			padding: 0;
			border: none;
			background: transparent;
			color: #000;
		}

		.tray-chevron {
			cursor: pointer;
		}

		.tray-backdrop {
			position: fixed;
			inset: 0;
			z-index: 10000;
		}

		.tray-popup {
			position: absolute;
			bottom: calc(100% + 8px);
			right: 0;
			z-index: 10001;
			display: flex;
			flex-direction: column;
			gap: 6px;
			padding: 8px;
			min-width: 150px;
			background: var(--win-surface);
			border: 2px solid;
			border-color: var(--win-border-light) var(--win-border-darkest) var(--win-border-darkest) var(--win-border-light);
			box-shadow: inset 1px 1px 0 var(--win-border-mid), inset -1px -1px 0 var(--win-border-dark);

			.tray-popup-label {
				font-size: 10px;
				font-weight: bold;
				color: var(--color-text-secondary);
			}

			.tray-popup-row {
				display: flex;
				gap: 4px;
			}

			.tray-theme-btn {
				flex: 1;
				padding: 3px 6px;
				font-family: inherit;
				font-size: 11px;
				cursor: pointer;
				color: #000;
				background: var(--win-btn-face);
				border: 2px solid;
				border-color: var(--win-border-light) var(--win-border-darkest) var(--win-border-darkest) var(--win-border-light);
				box-shadow: inset 1px 1px 0 var(--win-border-mid), inset -1px -1px 0 var(--win-border-dark);

				&.selected {
					font-weight: bold;
					border-color: var(--win-border-darkest) var(--win-border-light) var(--win-border-light) var(--win-border-darkest);
					box-shadow: inset 1px 1px 0 var(--win-border-dark);
				}
			}
		}

		/* "Show desktop" is a Win7 affordance — Win95 never had one */
		.show-desktop {
			display: none;
		}
	
		/* =================== MOBILE MENU ===================== */
		.mobile-title {
			display: flex;
			align-items: center;
			gap: 6px;
			font-size: 14px;
			font-weight: bold;
			color: #000;
			flex: 1;
			min-width: 0;
			overflow: hidden;
			white-space: nowrap;
			text-overflow: ellipsis;
			padding: 0 6px;
	
			.mobile-title-icon {
				width: 16px;
				height: 16px;
				image-rendering: pixelated;
			}
		}
	
		.menu-backdrop {
			position: fixed;
			inset: 0;
			z-index: 9998;
		}
	
		.mobile-menu {
			position: fixed;
			bottom: var(--taskbar-height);
			left: 0;
			background: var(--win-surface);
			border: 2px solid;
			border-color: var(--win-border-light) var(--win-border-darkest) var(--win-border-darkest) var(--win-border-light);
			box-shadow: inset 1px 1px 0 var(--win-border-mid), inset -1px -1px 0 var(--win-border-dark);
			z-index: 10000;
			min-width: 200px;
			padding: 2px;
		}
	
		.menu-item {
			display: flex;
			align-items: center;
			gap: 8px;
			width: 100%;
			padding: 6px 12px;
			background: none;
			border: none;
			cursor: pointer;
			font-family: 'MS Sans Serif', 'Segoe UI', Tahoma, Geneva, Verdana, sans-serif;
			font-size: 12px;
			color: #000;
			text-align: left;
	
			&:hover {
				background: var(--win-titlebar-active, #000080);
				color: #fff;
			}
	
			&.active {
				font-weight: bold;
			}
	
			.menu-icon {
				width: 16px;
				height: 16px;
				flex-shrink: 0;
				image-rendering: pixelated;
			}
	
			.menu-label {
				overflow: hidden;
				text-overflow: ellipsis;
				white-space: nowrap;
			}
	
		}
	}

	/* ============== WIN7 AERO TASKBAR OVERRIDES ================== */
	:global([data-theme="win7aero"]) .taskbar {
		height: var(--taskbar-height);
		border: none;
		padding: 0;
		/* Aero is *frosted* glass — the blur is what makes it read as Win7 rather than
		   as a flat translucent strip. */
		backdrop-filter: blur(var(--taskbar-glass-blur)) saturate(1.5);
		-webkit-backdrop-filter: blur(var(--taskbar-glass-blur)) saturate(1.5);
		background:
			linear-gradient(to right, rgba(0,0,0,0.13) 50px, transparent 80px),
			linear-gradient(to left, rgba(0,0,0,0.13) 200px, transparent 230px),
			var(--win-taskbar-bg);

		.start-btn {
			/* The orb overhangs the top edge of the bar, as on Win7 */
			width: 54px;
			height: calc(100% + 4px);
			margin-top: -4px;
			display: flex;
			align-items: center;
			box-shadow: none;
			cursor: pointer;
			position: relative;
			border: none;
			background-color: transparent;
			background-image: url('../../assets/images/start_aero.png');
			background-size: 55px 55px;
			background-position: center;
			background-repeat: no-repeat;

			&:before {
				transition: opacity 0.3s ease-out, background-image 0.3s ease-out;
				height: 100%;
				width: 100%;
				content: '';
				position: absolute;
				inset: 0;
				border: 2px solid transparent;
				border-radius: 4px;
				pointer-events: none;
				opacity: 0;
				background-image: url('../../assets/images/start_aero_hover.png');
				background-size: inherit;
				background-position: inherit;
				background-repeat: no-repeat;
			}

			/* Soft halo bleeding onto the bar around the orb */
			&:after {
				content: '';
				position: absolute;
				left: 50%;
				top: 50%;
				width: 46px;
				height: 46px;
				transform: translate(-50%, -50%);
				border-radius: 50%;
				pointer-events: none;
				opacity: 0;
				transition: opacity 0.3s ease-out;
				box-shadow: 0 0 14px 5px rgba(140, 220, 255, 0.55);
			}

			&:hover, &:active {
				&:before {
					opacity: 1;
				}
				&:after {
					opacity: 1;
				}
			}

			&.active {
				&:before {
					opacity: 1;
					background-image: url('../../assets/images/start_aero_active.png');
				}
				&:after {
					opacity: 1;
				}
			}
		}

		.taskbar-divider {
			display: none;
		}

		.task-btn {
			min-width: 52px;
			max-width: 52px;
			height: var(--taskbar-btn-height);
			border: 1px solid transparent;
			border-radius: 2px;
			background: transparent;
			box-shadow: none;
			padding: 0;
			justify-content: center;
			transition: background 0.15s, border-color 0.15s, box-shadow 0.15s;
			position: relative;

			/* Cursor-anchored glow: --taskbar-item-x is written by trackGlow() on pointermove */
			&::before {
				content: '';
				position: absolute;
				inset: 0;
				z-index: 0;
				opacity: 0;
				border-radius: 2px;
				pointer-events: none;
				transition: opacity 0.4s;
				background:
					radial-gradient(circle at var(--taskbar-item-x, 50%) 100%, rgba(255,255,255,0.53) 5%, rgba(255,255,255,0) 40%),
					radial-gradient(circle at var(--taskbar-item-x, 50%) 100%, var(--taskbar-item-color, #8cd3ff) 10%, rgba(255,255,255,0) 80%);
				box-shadow: inset 0 0 1px 2px var(--taskbar-item-color, #8cd3ff);
			}

			&:hover::before {
				opacity: 1;
			}

			.task-icon,
			.task-label {
				position: relative;
				z-index: 1;
			}

			&:hover:not(.active) {
				background:
					radial-gradient(circle at bottom, rgba(191,220,250,0.667) 5%, transparent 15%),
					radial-gradient(circle at 0 50%, rgba(0,0,0,0.33), transparent),
					radial-gradient(circle at 100% 50%, rgba(0,0,0,0.33), transparent),
					radial-gradient(circle at 0 50%, rgba(255,255,255,0.33), transparent),
					radial-gradient(circle at 100% 50%, rgba(255,255,255,0.33), transparent);
				background-size: 100%, 1px, 1px, 1px, 1px, 100%;
				background-repeat: no-repeat;
				background-position-x: center, 0, calc(100% - 1px), 1px, 100%, center;
			}

			/* Open window: the raised glass tile. The diagonal sheen top-left and the soft
			   shading bottom-right are what sell it as Aero rather than a flat rectangle. */
			&.active {
				border-color: rgba(0,0,0,0.53);
				box-shadow: inset 0 0 0 1px rgba(255,255,255,0.53);
				background:
					linear-gradient(155deg, rgba(255,255,255,0.667), rgba(255,255,255,0) 40%),
					radial-gradient(ellipse at bottom right, rgba(0,0,0,0), rgba(0,0,0,0.067) 64%, rgba(0,0,0,0) 65%);
			}

			/* Focused window: same tile, lit from within */
			&.focused {
				box-shadow: inset 0 0 0 1px rgba(255,255,255,0.667);
				background:
					linear-gradient(155deg, rgba(255,255,255,0.667), rgba(255,255,255,0) 40%),
					radial-gradient(ellipse at bottom right, rgba(0,0,0,0), rgba(0,0,0,0.067) 64%, rgba(0,0,0,0) 65%),
					linear-gradient(rgba(255,255,255,0.53), rgba(255,255,255,0.13) 60%, rgba(255,255,255,0.6));
			}

			&.active:hover {
				background-color: rgba(255,255,255,0.33);
			}

			.task-icon {
				width: 32px;
				height: 32px;
				image-rendering: auto;
			}

			.task-label {
				display: none;
			}
		}

		.system-tray {
			gap: 4px;
			padding: 0 0 0 8px;
			height: 100%;
			/* Win7 separates the tray with a thin engraved line, not a border */
			box-shadow: inset 1px 0 0 rgba(0, 0, 0, 0.25), inset 2px 0 0 rgba(255, 255, 255, 0.13);
		}

		.tray-divider {
			display: none;
		}

		.tray-icons {
			gap: 1px;
			height: 100%;
		}

		.tray-btn {
			width: 20px;
			height: 20px;
			border-radius: 2px;
			color: #eaf4ff;

			&.tray-chevron:hover {
				background:
					radial-gradient(circle at bottom, rgba(191,220,250,0.667) 5%, transparent 15%),
					radial-gradient(circle at 0 50%, rgba(0,0,0,0.33), transparent),
					radial-gradient(circle at 100% 50%, rgba(0,0,0,0.33), transparent),
					radial-gradient(circle at 0 50%, rgba(255,255,255,0.33), transparent),
					radial-gradient(circle at 100% 50%, rgba(255,255,255,0.33), transparent);
				background-size: 100%, 1px, 1px, 1px, 1px, 100%;
				background-repeat: no-repeat;
				background-position-x: center, 0, calc(100% - 1px), 1px, 100%, center;
			}

			&.tray-chevron.active {
				background: rgba(255, 255, 255, 0.25);
				box-shadow: inset 0 0 0 1px rgba(255, 255, 255, 0.5);
			}
		}

		.tray-popup {
			border: 1px solid #000;
			border-radius: 7px;
			padding: 8px;
			backdrop-filter: blur(7px);
			-webkit-backdrop-filter: blur(7px);
			box-shadow:
				inset 0 0 0 1px rgba(255, 255, 255, 0.667),
				2px 2px 15px 1px rgba(0, 0, 0, 0.6);
			background:
				linear-gradient(rgba(255,255,255,0) 30px, rgba(255,255,255,0.70) 40%, rgba(255,255,255,0) 41%),
				linear-gradient(140deg, rgba(255,255,255,0.33) 70px, transparent 100px),
				linear-gradient(229deg, rgba(255,255,255,0.33) 70px, transparent 100px),
				var(--theme-color);

			.tray-popup-label {
				color: #fff;
				font-family: 'Segoe UI', Arial, sans-serif;
				text-shadow: 0 1px 2px rgba(0, 0, 0, 0.5);
				font-weight: 600;
			}

			.tray-theme-btn {
				border: 1px solid #8e8f8f;
				border-radius: 3px;
				background: linear-gradient(#f2f2f2 45%, #ebebeb 45%, #cfcfcf);
				box-shadow: inset 0 0 0 1px rgba(255, 255, 255, 0.8);
				font-family: 'Segoe UI', Arial, sans-serif;
				min-height: 23px;

				&:hover {
					background: linear-gradient(#eaf6fd 45%, #bee6fd 45%, #a7d9f5);
					border-color: #3c7fb1;
				}

				&.selected {
					border-color: #6d91ab;
					background: linear-gradient(#e5f4fc, #c4e5f6 30% 50%, #98d1ef 50%, #68b3db);
					box-shadow: inset 1px 1px 0 rgba(0, 0, 0, 0.2);
				}
			}
		}

		.clock {
			border: none;
			box-shadow: none;
			color: #ffffff;
			font-family: 'Segoe UI', Arial, sans-serif;
			font-size: 12px;
			line-height: 1.25;
			padding: 0 10px;
			height: 100%;
			gap: 0;
			text-shadow: 0 1px 2px rgba(0, 0, 0, 0.6);
			border-radius: 2px;

			&:hover {
				background: rgba(255, 255, 255, 0.12);
				box-shadow: inset 0 0 0 1px rgba(255, 255, 255, 0.25);
			}

			/* Time over date, both centred — the Win7 tray clock */
			.clock-date {
				display: block;
				font-size: 11px;
			}
		}

		/* The sliver at the far end of the bar */
		.show-desktop {
			display: block;
			width: 12px;
			height: 100%;
			flex-shrink: 0;
			margin-left: 6px;
			padding: 0;
			cursor: pointer;
			border: none;
			border-radius: 1px;
			box-shadow:
				inset 1px 0 0 rgba(0, 0, 0, 0.6),
				inset 2px 0 0 rgba(238, 238, 238, 0.47);
			background:
				linear-gradient(to bottom, rgba(255,255,255,0.2), rgba(0,0,0,0.2), rgba(255,255,255,0.13)),
				radial-gradient(circle at 150% 100%, transparent 65% 70%, rgba(255,255,255,0.2) 75%);

			&:hover {
				background-color: rgba(255, 255, 255, 0.2);
			}

			&:active {
				background-color: rgba(255, 255, 255, 0.53);
			}
		}

		.mobile-title {
			color: #fff;
			text-shadow: 0 1px 2px rgba(0, 0, 0, 0.5);
		}

		.mobile-menu {
			background: rgba(40, 70, 130, 0.88);
			backdrop-filter: blur(30px) saturate(1.4);
			-webkit-backdrop-filter: blur(30px) saturate(1.4);
			border: 1px solid rgba(150, 200, 255, 0.25);
			border-radius: 6px 6px 0 0;
			box-shadow: 0 -4px 20px rgba(0, 0, 0, 0.25);
		}

		.menu-item {
			color: #ffffff;
			font-family: 'Segoe UI', Arial, sans-serif;
			border-radius: 3px;

			&:hover {
				background: rgba(255, 255, 255, 0.15);
			}
		}

		&::before {
			content: '';
			position: absolute;
			inset: 0;
			/* Darkening pass + the faint diagonal streaks that give Aero glass its texture */
			background:
				linear-gradient(to right, rgba(0,0,0,0.24), rgba(0,0,0,0.24) 70%, rgba(0,0,0,0.4) 90%),
				linear-gradient(54deg,
					rgba(0,0,0,0.13) 0 4%,
					rgba(102,102,102,0.07) 6%,
					rgba(0,0,0,0.13) 8% 16%,
					rgba(170,170,170,0.07) 18%,
					rgba(0,0,0,0.13) 24%,
					rgba(187,187,187,0.13) 26%,
					rgba(0,0,0,0.13) 33% 35%,
					rgba(187,187,187,0.13) 40%,
					rgba(0,0,0,0.13) 42%,
					rgba(187,187,187,0.13) 47%,
					rgba(0,0,0,0.13) 50% 56%,
					rgba(187,187,187,0.13) 63%,
					rgba(0,0,0,0.13) 69%,
					rgba(187,187,187,0.13) 70%,
					rgba(0,0,0,0.13) 74%,
					rgba(187,187,187,0.13) 79%,
					rgba(0,0,0,0.13) 84%,
					rgba(170,170,170,0.13) 86%,
					rgba(0,0,0,0.13) 87%,
					rgba(187,187,187,0.07) 90%
				) left center / 100vw 100vh;
			box-shadow:
				inset 0 1px 0 rgba(0,0,0,0.667),
				inset 0 2px 0 rgba(255,255,255,0.667);
			pointer-events: none;
		}

		&.mobile {
			--taskbar-height: 52px;
			height: var(--taskbar-height);

			.start-btn {
				height: 38px;
				margin-top: 0;
				background: rgba(255, 255, 255, 0.1);
				border: 1px solid rgba(255, 255, 255, 0.2);
				border-radius: 4px;
				box-shadow: none;
				color: #fff;

				&:after {
					content: none;
				}
			}
		}
	}
</style>
