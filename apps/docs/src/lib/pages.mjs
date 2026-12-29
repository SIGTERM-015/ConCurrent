// A file of /docs as a page of the site. The files are read where they are, and nothing is copied: what GitHub shows and what
// the site shows is the same text. Only the links change: there they lead to files and to the stable server, and here to pages
// and to the server of this version.
import { posix } from 'node:path';
import { BASE, idOf, REF, REPO, SERVER, SERVERS } from '../../site.mjs';

/** `file` is its path in /docs. */
export function linksToPages(markdown, file) {
	let fenced = false;
	return markdown
		.split('\n')
		.map((line) => {
			if (/^\s*```/.test(line)) fenced = !fenced;
			if (fenced) return line;
			// A line with both servers tells one from the other.
			const both = line.includes(SERVERS.nightly);
			return line.replace(/(!?)\[((?:[^\]\\]|\\.)*)\]\(([^)\s]+)\)/g, (match, image, text, target) => {
				if (!image && !both && URL.parse(target)?.origin === SERVERS.stable) return match.replaceAll(new URL(SERVERS.stable).host, new URL(SERVER).host);
				if (image || /^[a-z]+:|^#/.test(target)) return match;
				const [path, hash] = target.split('#');
				const at = posix.normalize(posix.join('docs', posix.dirname(file), path));
				const page = /^docs\/(.+\.md)$/.exec(at)?.[1];
				const to = page === undefined ? `${REPO}/blob/${REF}/${at}` : page === 'README.md' ? `${BASE}/` : `${BASE}/${idOf(page)}/`;
				return `[${text}](${to}${hash ? '#' + hash : ''})`;
			});
		})
		.join('\n');
}

/** What the site needs to know of a page, and its text without the title. `index` is what docs/README.md says. */
export function toPage(markdown, file, index) {
	const heading = /^# (.+)\n+/.exec(markdown);
	if (!heading) throw new Error(`docs/${file} must start with a "# " heading`);
	const id = idOf(file);
	const home = id === 'index';
	const { title, description } = home ? { title: index.home.title, description: index.home.tagline } : (index.pages.get(id) ?? {});
	if (title !== heading[1]) throw new Error(`docs/README.md does not have "${heading[1]}", which is docs/${file}`);
	const data = { title, description, editUrl: `${REPO}/edit/main/docs/${file}` };
	const body = linksToPages(markdown.slice(heading[0].length), file);
	// The first line of the first page goes beside the print.
	return home ? { id, body: body.replace(description, '').trimStart(), data: { ...data, template: 'splash', hero: { tagline: description } } } : { id, body, data };
}
