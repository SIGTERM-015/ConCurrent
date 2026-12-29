import starlight from '@astrojs/starlight';
import { defineConfig } from 'astro/config';
import { readFileSync } from 'node:fs';
import { BASE, indexOf, MOVED, REPO, SITE } from './site.mjs';

const { home, sections } = indexOf(readFileSync(new URL('../../docs/README.md', import.meta.url), 'utf8'));

export default defineConfig({
	site: SITE,
	base: BASE || '/',
	trailingSlash: 'always',
	redirects: Object.fromEntries(Object.entries(MOVED).map(([from, to]) => [`/${from}`, to === 'index' ? `${BASE}/` : `${BASE}/${to}/`])),
	// The pages and their pictures are in /docs, and the icon and the sky in the app.
	vite: { server: { fs: { allow: ['../..'] } } },
	integrations: [
		starlight({
			title: 'ConCurrent',
			description: home.tagline,
			defaultLocale: 'root',
			locales: { root: { label: 'English', lang: 'en' } },
			social: [{ icon: 'github', label: 'GitHub', href: REPO }],
			markdown: { processedDirs: ['../../docs'] },
			credits: false,
			customCss: [
				'@fontsource-variable/gelasio/wght.css',
				'@fontsource-variable/gelasio/wght-italic.css',
				'@fontsource-variable/geist-mono/index.css',
				'./src/styles/brand.css',
				'./src/styles/site.css',
			],
			expressiveCode: {
				themes: ['github-dark-default', 'github-light-default'],
				styleOverrides: {
					borderRadius: '0.5rem',
					borderColor: 'var(--cc-hairline)',
					codeFontFamily: 'var(--cc-font-mono)',
					uiFontFamily: 'var(--cc-font-sans)',
					codeBackground: 'var(--cc-code-bg)',
					frames: {
						editorBackground: 'var(--cc-code-bg)',
						terminalBackground: 'var(--cc-code-bg)',
						terminalTitlebarBackground: 'var(--cc-surface)',
						editorTabBarBackground: 'var(--cc-surface)',
						frameBoxShadowCssValue: 'none',
					},
				},
			},
			components: {
				Header: './src/components/Header.astro',
				Hero: './src/components/Hero.astro',
				PageTitle: './src/components/PageTitle.astro',
				Sidebar: './src/components/Sidebar.astro',
				SiteTitle: './src/components/SiteTitle.astro',
			},
			routeMiddleware: './src/route-data.ts',
			sidebar: sections.map(({ label, groups }) => ({ label, items: groups.map((group) => ({ label: group.label, items: group.pages.map(({ id }) => id) })) })),
		}),
	],
});
