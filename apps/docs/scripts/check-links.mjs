import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parse } from 'parse5';
import { BASE, SITE } from '../site.mjs';

const dist = fileURLToPath(new URL('../dist/', import.meta.url));
const files = new Set();
const pages = new Map();

function indexDirectory(directory = '') {
	for (const entry of readdirSync(join(dist, directory), { withFileTypes: true })) {
		const path = join(directory, entry.name);
		if (entry.isDirectory()) indexDirectory(path);
		else files.add(path);
	}
}

function collect(node, page) {
	const attrs = Object.fromEntries((node.attrs ?? []).map(({ name, value }) => [name, value]));
	if (attrs.id) page.ids.add(attrs.id);
	if (node.tagName === 'a' && attrs.name) page.ids.add(attrs.name);
	for (const key of ['href', 'src', 'poster', 'action']) {
		if (key in attrs) page.links.add(attrs[key]);
	}
	for (const child of node.childNodes ?? []) collect(child, page);
}

indexDirectory();
for (const file of files) {
	if (!file.endsWith('.html')) continue;
	const page = { ids: new Set(), links: new Set() };
	collect(parse(readFileSync(join(dist, file), 'utf8')), page);
	pages.set(file, page);
}
if (!pages.has('index.html')) throw new Error('Missing dist/index.html');

function check(link, from) {
	const url = new URL(link, from);
	if (url.origin !== SITE) return;
	const path = decodeURIComponent(url.pathname);
	if (path !== BASE && !path.startsWith(BASE + '/')) return 'outside the site base';
	const relative = path.slice(BASE.length).replace(/^\//, '');
	const file = files.has(relative) ? relative : join(relative, 'index.html');
	if (!files.has(file)) return 'missing file';
	const fragment = decodeURIComponent(url.hash.slice(1));
	if (fragment && pages.has(file) && !pages.get(file).ids.has(fragment)) return 'missing anchor';
}

let count = 0;
for (const [file, { links }] of pages) {
	const from = new URL(BASE + '/' + file.replace(/(^|\/)index\.html$/, '$1'), SITE);
	for (const link of links) {
		let error;
		try {
			error = check(link, from);
		} catch (cause) {
			error = cause.message;
		}
		if (error) {
			console.error(`${file} -> ${link} (${error})`);
			process.exitCode = 1;
		}
		count++;
	}
}
if (!process.exitCode) console.log(`Checked ${count} references across ${pages.size} HTML files.`);
