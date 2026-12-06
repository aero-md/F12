import { sveltekit } from '@sveltejs/kit/vite';
import { defineConfig } from 'vite';

export default defineConfig(({ mode }) => ({
	plugins: [sveltekit()],
	build: {
		// Dev keeps maps; shipping them added ~560 KB to the deployed site for nothing
		sourcemap: mode !== 'production'
	}
}));
