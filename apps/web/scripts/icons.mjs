// Renders the PNG app icons from public/icon.svg. Run once after changing the icon: node scripts/icons.mjs
import { readFile } from 'node:fs/promises';
import { chromium } from 'playwright';

const svg = await readFile(new URL('../public/icon.svg', import.meta.url), 'utf8');
const browser = await chromium.launch();
const page = await browser.newPage();
for (const [name, size, pad] of [['icon-192.png', 192, 0], ['icon-512.png', 512, 0], ['icon-maskable-512.png', 512, 0.2]]) {
  await page.setViewportSize({ width: size, height: size });
  await page.setContent(
    `<body style="margin:0;background:#f6f0e2;display:grid;place-items:center;width:${size}px;height:${size}px">` +
      `<div style="width:${size * (1 - pad)}px;height:${size * (1 - pad)}px">${svg.replace('<svg ', '<svg width="100%" height="100%" ')}</div></body>`,
  );
  await page.screenshot({ path: new URL(`../public/${name}`, import.meta.url).pathname });
}
// Android paints the small icon of a notification in one colour, so only the lines count.
const [mark] = /<path[^>]*>/.exec(svg);
await page.setViewportSize({ width: 96, height: 96 });
await page.setContent(`<body style="margin:0"><svg width="96" height="96" viewBox="0 0 36 36" style="display:block">${mark.replace(/stroke="#\w+"/, 'stroke="#fff"').replace(/ transform="[^"]*"/, '')}</svg></body>`);
await page.screenshot({ path: new URL('../public/badge-96.png', import.meta.url).pathname, omitBackground: true });
await browser.close();
