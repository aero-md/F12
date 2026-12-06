<script lang="ts">
	import '$lib/assets/theme.css';
	import { watchTabFavicon } from '$lib/favicon';
	import { greetConsole } from '$lib/devConsole';
	import { i18n } from '$lib/stores/i18n.svelte';
	import { windowsState } from '$lib/stores/windows.svelte';
	import { themeState } from '$lib/stores/theme.svelte';
	import { wallpaperState } from '$lib/stores/wallpaper.svelte';
	import { isFirstRun } from '$lib/stores/firstRun';
	import AppTaskbar from '$lib/components/Shared/AppTaskbar.svelte';
	import StartMenu from '$lib/components/Shared/StartMenu.svelte';
	import { onMount } from 'svelte';

	let { children } = $props();

	let bgStyle = $derived(wallpaperState.backgroundStyle);
	let startMenuOpen = $state(false);

	onMount(() => {
		greetConsole();
		themeState.init();
		i18n.init();
		windowsState.init();
		wallpaperState.init();

		// First visit: greet with the theme picker, centred and on top.
		if (isFirstRun()) {
			windowsState.open('welcome', { center: true, width: 460, height: 340 });
		}

		return watchTabFavicon();
	});

	// Sync wallpaper collection when theme changes
	$effect(() => {
		const theme = themeState.current;
		if (theme) {
			wallpaperState.setTheme(theme);
		}
	});
</script>

<!--
	viewport and description live in app.html: there were two conflicting viewport tags, the
	second of which also blocked pinch-zoom. Zoom is left enabled — an interface this small
	needs it more than most.
-->
<svelte:head>
	<link rel="icon" href="/favicon.svg" />
</svelte:head>

<div
	class="desktop"
	style="{bgStyle}"
	role="presentation"
	onpointerdown={() => windowsState.unfocusAll()}
>
	{@render children()}
</div>

<StartMenu open={startMenuOpen} onclose={() => startMenuOpen = false} />
<AppTaskbar bind:startMenuOpen />

<style>
	.desktop {
		position: relative;
		width: 100vw;
		height: calc(100vh - var(--taskbar-height));
		overflow: hidden;
		background-size: cover;
		background-position: center;

		:global([data-theme="win95"]) & {
			image-rendering: pixelated;
		}
	}
</style>
