// Renders public/og.jpg, the picture that chats show next to a link. Run after changing the print or the logo:
// node scripts/og.mjs
import { readFile } from 'node:fs/promises';
import { chromium } from 'playwright';
import { createServer } from 'vite';

const at = (path) => new URL(path, import.meta.url);
const font = (await readFile(at('../node_modules/@fontsource-variable/newsreader/files/newsreader-latin-opsz-normal.woff2'))).toString('base64');
const [mark] = /<path[^>]*>/.exec(await readFile(at('../public/icon.svg'), 'utf8'));
const server = await createServer({ root: at('..').pathname, logLevel: 'error', server: { port: 5199 } });
await server.listen();
const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1200, height: 630 } });
await page.route('**/og', (route) =>
  route.fulfill({
    contentType: 'text/html; charset=utf-8',
    body: `<!doctype html><html data-theme="dark"><style>
      @font-face { font-family: News; src: url(data:font/woff2;base64,${font}); font-weight: 200 800; }
      html { --print: #dccdbd; --print-hot: #ec6a3e; }
      body { margin: 0; width: 1200px; height: 630px; overflow: hidden; position: relative; background: radial-gradient(circle at 80% 50%, #4a231b, #1c1418 58%); }
      canvas { position: absolute; right: -70px; top: -95px; height: 820px; rotate: 9deg; }
      div { position: absolute; left: 76px; top: 0; bottom: 0; display: flex; flex-direction: column; justify-content: center; gap: 26px; color: #efe2d2; }
      svg { width: 132px; margin-left: -12px; }
      h1 { margin: 0; font: 500 108px/1 News; letter-spacing: -0.05em; }
      p { margin: 0; font: 400 44px/1.25 News; color: #e0805c; }
      small { margin-top: -10px; font: 400 25px/1.3 News; color: #b9a6a4; }
    </style><body><canvas width="510" height="620"></canvas>
    <div><svg viewBox="0 0 36 36">${mark.replace(/stroke="#\w+"/, 'stroke="#efe2d2"').replace(/ transform="[^"]*"/, '')}</svg><h1>ConCurrent</h1><p>Wrapped around your finger</p><small>A better control UI for PiShock and OpenShock</small></div>`,
  }),
);
await page.goto('http://localhost:5199/og');
await page.evaluate(async () => {
  const { drawInk } = await import('/src/ui/ink.ts');
  drawInk(document.querySelector('canvas').getContext('2d'), { x: 0.5, y: 0.5, level: 0.95, press: 1, ripples: [], mode: 'shock', time: 1240 });
  await document.fonts.ready;
});
await page.screenshot({ path: at('../public/og.jpg').pathname, type: 'jpeg', quality: 84 });
await browser.close();
await server.close();
