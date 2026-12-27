// The built app in Chromium, on a touch phone and on a desktop, against the stand-in Worker. Each test file runs
// in its own process with its own server and browser. SHOTS=<folder> keeps a screenshot of every screen.
import { mkdirSync } from 'node:fs';
import { chromium } from 'playwright';
import { afterAll, afterEach, beforeAll, beforeEach, expect } from 'vitest';
import { CLERK_HOST, startServer } from './server.mjs';

export const PHONE = { viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, hasTouch: true, isMobile: true };
export const DESKTOP = { viewport: { width: 1440, height: 900 } };
const shots = process.env.SHOTS;
export let w;
let browser, contexts, errors;

beforeAll(async () => {
  if (shots) mkdirSync(shots, { recursive: true });
  w = await startServer(Number(process.env.PORT ?? 4200) + Number(process.env.VITEST_POOL_ID));
  browser = await chromium.launch();
});
afterAll(async () => {
  await browser.close();
  await w.close();
});
beforeEach(() => {
  w.reset();
  contexts = [];
  errors = [];
});
afterEach(async () => {
  await Promise.all(contexts.map((c) => c.close()));
  expect(w.violations).toEqual([]);
  expect(errors).toEqual([]);
});

/** Stands in for Clerk's two hosted bundles: a session for `user`, with tokens as short as the server says. */
const CLERK_JS = `window.Clerk = {
  user: window.__user ? { id: window.__user, primaryEmailAddress: { emailAddress: window.__user + '@example.test' }, delete: async () => { sessionStorage.setItem('deleted', '1'); await window.Clerk.signOut(); } } : null,
  get isSignedIn() { return !!this.user },
  session: window.__user ? { getToken: () => window.__token() } : null,
  async load(options) { if (!options?.ui?.ClerkUI) throw new Error('Clerk was not loaded with Ui components') },
  mountSignIn(el) { el.textContent = 'Formulario de Clerk' },
  addListener() {},
  __internal_openReverification(props) { window.__asked = props },
  async signOut() { sessionStorage.setItem('out', '1'); location.reload() },
};`;

export async function open(options = PHONE, { user = 'ada', path = '/', block = 'block', init } = {}) {
  const context = await browser.newContext({ locale: 'es-ES', timezoneId: 'Europe/Madrid', serviceWorkers: block, ...options });
  contexts.push(context);
  await context.exposeFunction('__token', () => w.token(user));
  await context.addInitScript((id) => (window.__user = sessionStorage.getItem('out') ? null : id), user);
  if (init) await context.addInitScript(init);
  await context.route(`https://${CLERK_HOST}/**`, (route) =>
    route.fulfill({
      contentType: 'text/javascript',
      headers: { 'access-control-allow-origin': '*' },
      body: route.request().url().includes('/ui@1/') ? 'window.__internal_ClerkUICtor = class {}' : CLERK_JS,
    }),
  );
  const page = await context.newPage();
  page.setDefaultTimeout(5000);
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto(w.origin + path);
  return page;
}
export const shot = async (page, name) => shots && page.screenshot({ path: `${shots}/${name}.png` });
export const linked = (page) => page.locator('.link', { hasText: 'Puesto' }).waitFor();
export const until = (check, what = String(check)) => expect.poll(check, { timeout: 5000, message: what }).toBeTruthy();
export const holds = () => w.messages.filter((m) => m.type === 'hold');
export const last = () => w.messages.at(-1)?.type;
/** A number at one side of the print, by its name. */
export const knob = (page, name) => page.getByRole('slider', { name, exact: true });
export const number = (page) => page.locator('.number').innerText();

/** Real touches, several fingers at once. */
export async function fingers(page) {
  const cdp = await page.context().newCDPSession(page);
  const down = new Map();
  const send = (type) =>
    cdp.send('Input.dispatchTouchEvent', { type, touchPoints: [...down].map(([id, p]) => ({ id, ...p })) });
  return {
    down: (id, p) => (down.set(id, p), send('touchStart')),
    move: (id, p) => (down.set(id, p), send('touchMove')),
    up: (id) => (down.delete(id), send('touchEnd')),
  };
}
export async function centre(locator) {
  await locator.waitFor();
  const box = await locator.boundingBox();
  return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
}
export async function holding(page) {
  const touch = await fingers(page);
  const at = await centre(page.locator('.touch'));
  await touch.down(1, at);
  await until(() => holds().length > 0);
  return { touch, at };
}
