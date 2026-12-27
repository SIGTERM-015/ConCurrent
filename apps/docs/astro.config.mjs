import starlight from '@astrojs/starlight';
import { defineConfig } from 'astro/config';
import { BASE, REPO, SIDEBAR, SITE } from './site.mjs';

export default defineConfig({
	site: SITE,
	base: BASE || '/',
	trailingSlash: 'always',
	redirects: { '/': `${BASE}/introduction/` },
	integrations: [
		starlight({
			title: 'ConCurrent',
			description: 'A shared remote for PiShock and OpenShock devices, on one Cloudflare Worker.',
			defaultLocale: 'root',
			locales: { root: { label: 'English', lang: 'en' } },
			social: [{ icon: 'github', label: 'GitHub', href: REPO }],
			editLink: { baseUrl: `${REPO}/edit/main/apps/docs/` },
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
				SiteTitle: './src/components/SiteTitle.astro',
			},
			routeMiddleware: './src/route-data.ts',
			sidebar: SIDEBAR,
		}),
	],
});
