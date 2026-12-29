// The `mermaid` blocks of /docs as pictures. GitHub draws them by itself, and here they are drawn when the site is built, so a
// page brings no program and asks nobody for anything. Their look is in site.css.
import { renderMermaidSVG } from 'beautiful-mermaid';

const BLOCK = /^```mermaid\n([\s\S]*?)^```$/gm;

/** It leaves room at the right and below for nothing. `svg` as wide and high as its boxes and lines. */
function cropped(svg) {
	const boxes = [...svg.matchAll(/<rect x="([\d.]+)" y="([\d.]+)" width="([\d.]+)" height="([\d.]+)"/g)].map((match) => match.slice(1).map(Number));
	const lines = [...svg.matchAll(/ points="([\d., ]+)" fill="none"/g)].flatMap(([, points]) => points.split(' ').map((point) => point.split(',').map(Number)));
	const width = Math.ceil(Math.max(...boxes.map(([x, , w]) => x + w), ...lines.map(([x]) => x)) + 2);
	const height = Math.ceil(Math.max(...boxes.map(([, y, , h]) => y + h), ...lines.map(([, y]) => y)) + 2);
	return svg.replace(/viewBox="[^"]*" width="[^"]*" height="[^"]*"/, `viewBox="0 0 ${width} ${height}" width="${width}" height="${height}"`);
}

function draw(source, id) {
	return (
		cropped(renderMermaidSVG(source, { padding: 2, layerSpacing: 28, transparent: true }))
			// It has its own colours, and asks Google for a typeface.
			.replace(/<style>[\s\S]*?<\/style>/, '')
			.replace(/(<svg[^>]*?) style="[^"]*"/, '$1')
			// The arrows are found by their name in the whole page.
			.replace(/(id="|url\(#)(arrowhead)/g, `$1${id}-$2`)
			// An empty line would end the block of HTML.
			.replace(/\n\s*/g, '')
	);
}

/** One that goes from left to right also goes from top to bottom, for a narrow screen. */
export function withDiagrams(markdown) {
	let count = 0;
	return markdown.replace(BLOCK, (_, source) => {
		const id = `diagram-${++count}`;
		const down = source.replace(/^(\s*(?:flowchart|graph)) LR/, '$1 TD');
		if (down === source) return `<figure class="diagram">${draw(source, id)}</figure>`;
		return `<figure class="diagram"><div class="across">${draw(source, id)}</div><div class="down">${draw(down, id + '-down')}</div></figure>`;
	});
}
