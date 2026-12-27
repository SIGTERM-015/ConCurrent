// Puts the built versions together as the one site that GitHub Pages serves: stable at the root, nightly under it.
// node scripts/assemble.mjs <out> <nightly dist> [stable dist]
//
// Until there is a stable release, every address at the root leads to the same page of nightly.
import { cpSync, existsSync, mkdirSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { BASES, SITE } from '../site.mjs';

const goTo = (url) =>
	`<!doctype html><meta charset="utf-8"><title>ConCurrent</title><link rel="canonical" href="${SITE}${url}"><meta http-equiv="refresh" content="0;url=${url}"><script>location.replace(${JSON.stringify(url)} + location.search + location.hash)</script><a href="${url}">ConCurrent</a>\n`;

export function assemble({ out, nightly, stable }) {
	rmSync(out, { recursive: true, force: true });
	if (stable) {
		cpSync(stable, out, { recursive: true });
		if (existsSync(join(out, 'nightly'))) throw new Error('A stable page is called "nightly", which is where the nightly docs go.');
	} else {
		for (const entry of readdirSync(nightly, { recursive: true, withFileTypes: true })) {
			if (!entry.isFile()) continue;
			const file = join(entry.parentPath, entry.name).slice(nightly.replace(/\/$/, '').length + 1);
			const to = join(out, file);
			const page = /^(.*\/)?index\.html$/.exec(file);
			// Programs that read text do not follow a page that redirects, and Pages looks for 404.html only here.
			if (!page && !/\.(txt|md)$/.test(file) && file !== '404.html') continue;
			mkdirSync(dirname(to), { recursive: true });
			if (page) writeFileSync(to, goTo(`${BASES.nightly}/${page[1] ?? ''}`));
			else cpSync(join(nightly, file), to);
		}
	}
	cpSync(nightly, join(out, 'nightly'), { recursive: true });
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
	const [out, nightly, stable] = process.argv.slice(2);
	if (!out || !nightly) throw new Error('node scripts/assemble.mjs <out> <nightly dist> [stable dist]');
	assemble({ out, nightly, stable });
}
