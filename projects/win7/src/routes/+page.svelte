<script lang="ts">
	import { programs } from '$lib/stores/programs';
	import AppWindow from '$lib/components/Shared/AppWindow.svelte';
</script>

<svelte:head>
	<title>F12</title>
</svelte:head>

<!--
	Every window is declared once, from the program registry in stores/programs.ts.
	Contents load lazily, so an unopened program costs nothing but its registry entry.
-->
{#each programs as prog (prog.id)}
	<AppWindow id={prog.id}>
		{#await prog.load() then { default: Content }}
			<Content />
		{/await}
	</AppWindow>
{/each}
