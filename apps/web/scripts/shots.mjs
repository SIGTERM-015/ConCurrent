// Screenshots of the built app in demo mode. Usage: pnpm build && pnpm shots [outDir] [prefix]
import { mkdir } from 'node:fs/promises';
import { chromium } from 'playwright';
import { preview } from 'vite';

const out = process.argv[2] ?? 'shots';
const prefix = process.argv[3] ?? 'web2';
await mkdir(out, { recursive: true });
const server = await preview({ preview: { port: 4317, strictPort: true }, logLevel: 'silent' });
const base = 'http://localhost:4317';
const browser = await chromium.launch();

const mobile = { viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, hasTouch: true, isMobile: true };
const desktop = { viewport: { width: 1440, height: 900 } };

async function open(ctxOpts, hash = '') {
  const ctx = await browser.newContext({ ...ctxOpts, locale: 'es-ES', serviceWorkers: 'block' });
  const page = await ctx.newPage();
  await page.goto(`${base}/${hash}`);
  await page.locator(hash ? '.side h1' : '.chip:has-text("Enlazado")').waitFor();
  await page.waitForTimeout(150);
  return page;
}
const shot = (page, name) =>
  page.screenshot({ path: `${out}/${prefix}-${name}.png` }).then(() => console.log(`${out}/${prefix}-${name}.png`));

// 1. Invited member control on mobile (with cap notch and limited modes)
let page = await open(mobile);
await shot(page, 'control-mobile');

// Hold the print and drag up past the cap: the level stops at 60 and the mark darkens.
const box = await page.locator('.touch').boundingBox();
const x = box.x + box.width / 2,
  y = box.y + box.height * 0.75;
await page.mouse.move(x, y);
await page.mouse.down();
await page.mouse.move(x, y - box.height * 0.6, { steps: 12 });
await page.waitForTimeout(150);
await shot(page, 'control-cap-mobile');

// Lose the network mid-hold: the control freezes on the last acknowledged level and says when.
await page.mouse.move(x, y - box.height * 0.2, { steps: 4 });
await page.waitForTimeout(150);
await page.context().setOffline(true);
await page.locator('.chip:has-text("Sin enlace")').waitFor();
await page.mouse.up();
await shot(page, 'control-lost-mobile');
await page.context().close();

// 2. Owner control experience on mobile (no cap notch, Vibración/Sonido/Electro, deliberate Electro sheet)
page = await open(mobile);
await page.locator('.device select').selectOption('collar-tuyo');
await page.locator('.chip:has-text("Enlazado")').waitFor();
await page.waitForTimeout(150);
await shot(page, 'control-owner-mobile');
await page.locator('button.mode-electro').click();
await page.locator('dialog[open]').waitFor();
await page.waitForTimeout(100);
await shot(page, 'control-electro-confirm-mobile');
await page.context().close();

// 3. Secondary screens on mobile + interactive sheets
for (const p of ['gente', 'juegos', 'conexiones', 'widgets']) {
  page = await open(mobile, `#/${p}`);
  await shot(page, `${p}-mobile`);
  if (p === 'gente') {
    await page.locator('.row', { hasText: 'Vera' }).click();
    await page.locator('dialog[open]').waitFor();
    await page.waitForTimeout(100);
    await shot(page, 'gente-grant-mobile');
  } else if (p === 'juegos') {
    await page.locator('.row', { hasText: 'Ruleta rusa' }).click();
    await page.locator('dialog[open]').waitFor();
    await page.waitForTimeout(100);
    await shot(page, 'juegos-ruleta-brief-mobile');
  } else if (p === 'conexiones') {
    await page.locator('button:has-text("+ Añadir conexión")').click();
    await page.locator('dialog[open]').waitFor();
    await page.waitForTimeout(100);
    await shot(page, 'conexiones-add-mobile');
  }
  await page.context().close();
}

// 4. Desktop views (invited + owner + gente + conexiones)
page = await open(desktop);
await shot(page, 'control-desktop');
await page.locator('.device select').selectOption('collar-tuyo');
await page.locator('.chip:has-text("Enlazado")').waitFor();
await page.waitForTimeout(150);
await shot(page, 'control-owner-desktop');
await page.context().close();

for (const p of ['gente', 'juegos', 'conexiones', 'widgets']) {
  page = await open(desktop, `#/${p}`);
  await shot(page, `${p}-desktop`);
  await page.context().close();
}

await browser.close();
await new Promise((r) => server.httpServer.close(r));
