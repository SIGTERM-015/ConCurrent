// Renders the app icons from the icon.svg of each set, for the web and for Android, and the skies that are too heavy to
// draw on a phone. Run once after changing any of them: node scripts/icons.mjs
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { chromium } from 'playwright';
import { cut, SHARP } from './skies.mjs';

const browser = await chromium.launch();
const page = await browser.newPage();
const at = (path) => new URL(`../${path}`, import.meta.url);
const read = (path) => readFile(at(path), 'utf8');
/** A drawing as WebP, which keeps what is transparent. */
const webp = async (svg, width, height, path) => {
  await page.setContent('');
  const data = await page.evaluate(async ([svg, width, height]) => {
    const image = new Image(width, height);
    image.src = URL.createObjectURL(new Blob([svg], { type: 'image/svg+xml' }));
    await image.decode();
    const canvas = Object.assign(document.createElement('canvas'), { width, height });
    canvas.getContext('2d').drawImage(image, 0, 0, width, height);
    return canvas.toDataURL('image/webp', 0.75).split(',')[1];
  }, [svg, width, height]);
  await writeFile(at(path), Buffer.from(data, 'base64'));
};
const square = (svg) => svg.replace('rx="8"', '');
// A mask cuts the corners, so there the square of the icon goes on and only the mark gets smaller.
const spread = (svg) => square(svg).replace('translate(4 4) scale(.78)', 'translate(6.8 6.8) scale(.622)');
// Apple shows black where an icon is transparent, so the corners have a colour.
for (const [dir, corners] of [['', '#f6f0e2'], ['nightly/', '#642a4d'], ['nightly/aurora/', '#0a3a40']]) {
  const icon = await read(`public/${dir}icon.svg`);
  for (const [name, size, svg] of [['icon-192.png', 192, icon], ['icon-512.png', 512, icon], ['icon-maskable-512.png', 512, spread(icon)]]) {
    await page.setViewportSize({ width: size, height: size });
    await page.setContent(`<body style="margin:0;background:${corners}">` + svg.replace('<svg ', `<svg style="display:block" width="${size}" height="${size}" `));
    await page.screenshot({ path: at(`public/${dir}${name}`).pathname });
  }
}
// Android draws the mark itself, over a square of 108dp.
const res = '../android/app/src/nightly/res/drawable-nodpi/';
await mkdir(at(res), { recursive: true });
for (const [dir, name] of [['nightly/', 'ic_sky_dusk'], ['nightly/aurora/', 'ic_sky_aurora']])
  await webp(square(await read(`public/${dir}icon.svg`)).replace(/<path[^>]*translate\(4 4\)[^>]*>/, ''), 432, 432, `${res}${name}.webp`);
for (const paper of ['light', 'dark'])
  for (const layer of ['sky', 'clouds']) {
    const svg = 'data:image/svg+xml;base64,' + Buffer.from(await read(`art/${layer}-${paper}.svg`)).toString('base64');
    for (const [size, how] of Object.entries(SHARP)) await writeFile(at(`public/nightly/${layer}-${paper}-${size}.webp`), Buffer.from(await page.evaluate(cut, [svg, how, 0.75]), 'base64'));
  }
// Android paints the small icon of a notification in one colour, so only the lines count.
const [mark] = /<path[^>]*>/.exec(await read('public/icon.svg'));
await page.setViewportSize({ width: 96, height: 96 });
await page.setContent(`<body style="margin:0"><svg width="96" height="96" viewBox="0 0 36 36" style="display:block">${mark.replace(/stroke="#\w+"/, 'stroke="#fff"').replace(/ transform="[^"]*"/, '')}</svg></body>`);
await page.screenshot({ path: at('public/badge-96.png').pathname, omitBackground: true });
await browser.close();
