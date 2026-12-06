import adapter from '@sveltejs/adapter-static';

/** @type {import('@sveltejs/kit').Config} */
const config = {
	kit: {
		adapter: adapter({
			pages: 'build',
			assets: 'build',
			fallback: 'index.html' // SPA mode — toutes les routes tombent sur index.html
		}),
		// Servie sous f12.suns.red/win7/ (cf. CONTRACT.md à la racine du dépôt)
		paths: {
			base: '/win7'
		}
	}
};

export default config;
