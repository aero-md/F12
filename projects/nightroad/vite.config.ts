import { defineConfig } from 'vite';

// Servi sous /nightroad/ en prod : chemins relatifs partout (base './').
// Sortie dans build/ : déjà gitignorée par projects/*/build/ à la racine de F12.
export default defineConfig({
	base: './',
	build: {
		outDir: 'build',
		emptyOutDir: true,
		target: 'es2022',
		chunkSizeWarningLimit: 1500,
	},
});
