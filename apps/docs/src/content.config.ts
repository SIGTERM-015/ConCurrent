import { readdir, readFile } from 'node:fs/promises';
import { relative } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { docsSchema } from '@astrojs/starlight/schema';
import type { Loader } from 'astro/loaders';
import { defineCollection } from 'astro:content';
import { withDiagrams } from './lib/diagrams.mjs';
import { index } from './lib/index';
import { toPage } from './lib/pages.mjs';

/** Every page is a file of /docs. */
const repositoryDocs: Loader = {
	name: 'repository-docs',
	async load({ config, store, parseData, renderMarkdown, watcher }) {
		const folder = fileURLToPath(new URL('../../docs/', config.root));
		const read = async () => {
			const files = (await readdir(folder, { recursive: true })).filter((file) => /\.mdx?$/.test(file));
			const pages = await Promise.all(files.map(async (file) => ({ path: folder + file, ...toPage(await readFile(folder + file, 'utf8'), file, index) })));
			const lost = [...index.pages.keys()].filter((id) => !pages.some((page) => page.id === id));
			if (lost.length > 0) throw new Error(`docs/README.md has pages that are not there: ${lost.join(', ')}`);
			store.clear();
			for (const { path, id, body, data } of pages) {
				const rendered = await renderMarkdown(withDiagrams(body), { fileURL: pathToFileURL(path) });
				store.set({ id, body, data: await parseData({ id, data, filePath: path }), filePath: relative(fileURLToPath(config.root), path), rendered, assetImports: rendered.metadata?.imagePaths as string[] });
			}
		};
		await read();
		watcher?.add(folder);
		watcher?.on('change', (path) => void (path.startsWith(folder) && read()));
	},
};

export const collections = { docs: defineCollection({ loader: repositoryDocs, schema: docsSchema() }) };
