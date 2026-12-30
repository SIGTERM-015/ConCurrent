// The built app in Chromium, on a touch phone and on a desktop, against the stand-in Worker. Each test file runs
// in its own process with its own server and browser. SHOTS=<folder> keeps a screenshot of every screen.
import { OWNER_GRANT } from '@concurrent/core';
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
  // A hub is no part of the page: it calls the server by itself, with the token that it was told.
  await context.exposeFunction('__calls', (domain, token) => domain === new URL(w.origin).host && w.hubCalls(token));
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
export const number = (page) => page.locator('.number').first().innerText();
/** What each knob says, the highest first. */
export const saysOf = (knobs) => knobs.locator('input').evaluateAll((all) => all.map((one) => one.getAttribute('aria-valuetext')));
/** The line under the print. */
export const line = (page, text) => page.locator('.line p', { hasText: text }).waitFor();
/** The light beside the name while something is sent. */
export const sending = (page) => page.locator('.link', { hasText: 'Enviando' }).waitFor();
/** Why the print cannot be used, on the print itself. */
export const stamp = (page, text) => page.locator('.stamp', { hasText: text }).waitFor();
/** What somebody may do: only vibrate, up to 40 and for 10 s, but for `change`. */
export const lent = (change) => ({ view: true, vibrate: true, sound: false, shock: false, maxIntensity: 40, maxDuration: 10, cooldown: 0, games: false, webhooks: false, ...change });
/** The keyboard is on it. The focus moves just after what it goes to is there. */
export const focused = (one) => expect.poll(() => one.evaluate((el) => el === document.activeElement), { timeout: 5000 }).toBe(true);
/** How much of the page is out of the window, to the side and down. */
export const spare = (page) => page.evaluate(() => [document.documentElement.scrollWidth - innerWidth, document.documentElement.scrollHeight - innerHeight]);
/** Nothing is cut at the side. */
export const fits = async (page, where) => expect((await spare(page))[0], where).toBeLessThanOrEqual(0);
/** Opens a list by its button and takes one. `Cada 10 min` is the number inside the list of the vibration before a shock. */
export async function choose(button, what) {
  const page = button.page();
  await button.click();
  const list = page.locator('.unfolded');
  const [, n, unit] = /^Cada (\d+) (min|h)$/.exec(what) ?? [];
  if (n && (await list.locator('.num').count())) {
    // With only one unit there is nothing to choose.
    const units = list.getByRole('button', { name: unit === 'h' ? 'Horas' : 'Minutos' });
    if (await units.count()) await units.click();
    await list.locator('.num').fill(n);
    await list.locator('.num').press('Enter');
  } else await list.getByText(what, { exact: true }).click();
  await list.waitFor({ state: 'detached' });
}
/** All that a list offers. */
export async function optionsOf(button) {
  await button.click();
  const all = await button.page().locator('.unfolded .option').allInnerTexts();
  await button.page().keyboard.press('Escape');
  return all;
}
/** Two taps that come before the page can draw anything in between. */
export const twice = (button) => button.evaluate((el) => (el.click(), el.click()));
/** Unfolds the modes and takes one. */
export async function pick(page, mode) {
  await page.getByRole('button', { name: /^(Modo|Mode): / }).click();
  await page.locator('.stack').getByRole('button', { name: mode, exact: true }).click();
}
/** The modes that there are: the one in use, and the ones that it unfolds. */
export async function modesOf(page) {
  const button = page.getByRole('button', { name: /^Modo: / });
  if (!(await button.count())) return [(await page.locator('.mode.only').getAttribute('aria-label')).replace('Modo: ', '')];
  await button.click();
  const all = await page.locator('.stack .mode').allInnerTexts();
  await button.click();
  return all.map((one) => one.trim());
}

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

export const HUB_VIEW = {
  id: 'd1', name: 'Collar', spaceId: 's1', kind: 'pishock', owner: true, ownerName: 'Ada', linked: true, ways: [{ way: 'usb', online: true }], shocker: 420, worn: true, warn: null, ownWarn: false, told: false, takes: null,
  paused: false, pausedUntil: null, online: true, lastUse: null,
  grant: OWNER_GRANT,
};
/** The Android app around the offline panel: it puts the hub in the page, keeps what the page says and answers every order. */
export const hubApp = (devices = [HUB_VIEW]) => `(() => {
  if (self !== top) return;
  const said = (window.__said = []);
  let devices = ${JSON.stringify(devices)};
  const say = (message) => hub.onmessage?.({ data: JSON.stringify(message) });
  window.__takes = true;
  window.__online = (online) => say({ devices: (devices = devices.map((d) => ({ ...d, online, ways: [{ way: 'usb', online }] }))) });
  const hub = (window.concurrentHub = {
    onmessage: null,
    postMessage(text) {
      const { hello, device, order, change } = JSON.parse(text);
      said.push({ t: Date.now(), hello, device, order, change });
      if (hello) setTimeout(() => say({ devices }), 20);
      if (change) devices = devices.map((d) => (d.id === device ? { ...d, ...change } : d));
      if (order) setTimeout(() => say({ device, answer: { n: order.n, ok: window.__takes } }), 20);
    },
  });
  // A phone that could use a band.
  Object.defineProperty(navigator, 'bluetooth', { value: {}, configurable: true });
})();`;

/**
 * A hub on the USB of this computer, behind the port that the browser gives. It answers as the real one does, and what it
 * prints has secrets in it. Every line that it is told goes to the storage, where another tab can read it after this one
 * is gone. `radio: false` is one that is still starting, and `granted` one that this browser may use without asking.
 * With OpenShock it has the networks `saved`, joins those of `wifi`, by their passwords, and calls the server from there unless
 * `reaches` is false. With a `job` it is on the cable of a phone, and the page is the one that the Android app opens for it.
 * What it is told besides orders is only in `__settings` and `__asked` of the page, because there are secrets in it.
 */
export const usbHub = ({ firmware = 'pishock', shockers = [420, 421], radio = true, granted = false, wifi = { 'Casa ñ': 'contraseña "1"' }, saved = [], reaches = true, job = null } = {}) => `(() => {
  if (self !== top) return;
  const LOG = 'test-hub';
  if (${granted} && !localStorage.getItem(LOG + '-granted')) localStorage.setItem(LOG + '-granted', '1');
  const listeners = { connect: [], disconnect: [] };
  const lines = [];
  let out = null, opened = false, plugged = localStorage.getItem(LOG + '-out') === null, radio = ${radio};
  const print = (line) => out?.enqueue(new TextEncoder().encode(line + '\\r\\n'));
  const info = () => 'TERMINALINFO: ' + JSON.stringify({ version: '1.0.5', type: 3, connected: radio, shockers: ${JSON.stringify(shockers)}.map((id) => ({ id, type: 1, paused: false })), networks: [{ ssid: 'home', password: 'hunter2' }], otk: 'pairing-key' });
  // Before a test makes them slow.
  const later = window.setTimeout.bind(window);
  const isOpenShock = ${firmware === 'openshock'}, networks = ${JSON.stringify(wifi)};
  const says = { '$rftxpin': 'RmtPin|15', '$keepalive': 'KeepAlive|false', '$estop enabled': 'EStopEnabled|true', '$estop pin': 'EStopPin|13', '$hostname': 'Hostname|Mi hub' };
  const secrets = { '$jsonconfig': 'JsonConfig|{"wifi":{"credentials":[{"ssid":"home","password":"hunter2"}]}}', '$rawconfig': 'RawConfig|hunter2', '$authtoken': 'AuthToken|hunter2' };
  let joined = true, credentials = ${JSON.stringify(saved)};
  /** Whether it is done with looking for its network. */
  window.__settled = true;
  window.__reaches = ${reaches};
  window.__asked = [];
  const begin = () => {
    print('rst:0xc (SW_CPU_RESET),boot:0x13 (SPI_FAST_FLASH_BOOT)');
    joined = window.__settled = false;
    later(() => print('  Version:  1.6.0\\r\\n    Board:  Pishock-2023'), 150);
    later(() => {
      const { domain, authToken } = window.__settings.backend;
      joined = credentials.some(({ ssid, password }) => Object.hasOwn(networks, ssid) && networks[ssid] === password);
      window.__settled = true;
      if (joined && window.__reaches) window.__calls(domain, authToken);
    }, 300);
  };
  /** What a hub with OpenShock says of itself, and its settings. False for anything else. */
  const talk = (line) => {
    if (!isOpenShock || line.startsWith('$rftransmit') || !line.startsWith('$')) return false;
    window.__asked.push(line.split(' {')[0]);
    if (says[line]) print('$SYS$|Response|' + says[line]);
    else if (secrets[line]) print('$SYS$|Response|' + secrets[line]);
    else if (line === '$networks') print('$SYS$|Response|Networks|' + JSON.stringify(credentials));
    else if (line === '$sysinfo') {
      print('$SYS$|Response|RTOSInfo|Free Heap|1234');
      print('$SYS$|Response|WiFiInfo|Connected|' + joined);
      if (joined) print('$SYS$|Response|WiFiInfo|SSID|home');
    } else if (line.startsWith('$jsonconfig ')) {
      let settings = null;
      try {
        settings = JSON.parse(line.slice(12));
      } catch {}
      if (window.__refuses || !settings?.wifi?.credentials?.[0]?.ssid) return print('$SYS$|Error|Failed to save config'), true;
      window.__settings = settings;
      credentials = settings.wifi.credentials;
      print('$SYS$|Success|Saved config, restarting...');
      begin();
    } else return false;
    return true;
  };
  /** It reads every 20 ms, and until then has room for 256 bytes. The rest is lost, and so is what it cannot print. */
  let waiting = 0;
  const fits = (bytes) => {
    if (!isOpenShock) return bytes;
    const taken = bytes.slice(0, Math.max(0, 256 - waiting));
    waiting += taken.length;
    later(() => (waiting -= taken.length), 20);
    return taken.filter((byte) => byte === 10 || (byte > 31 && byte < 127));
  };
  const take = (line) => {
    if (window.__mute) return;
    if (line.startsWith('{"cmd":"info"}')) return print(${firmware === 'pishock'} ? info() : '$SYS$|Error|Command "{"cmd":"info"}" not found');
    if (line === '$version') return print('  Version:  1.6.0\\r\\n  Board:    Pishock-2023');
    if (talk(line)) return;
    localStorage.setItem(LOG, JSON.stringify([...JSON.parse(localStorage.getItem(LOG) ?? '[]'), { t: Date.now(), tab: window.__tab ?? 1, line }]));
    if (window.__deaf) return;
    print(line.startsWith('$rftransmit') ? '$SYS$|Success|Command sent' : 'Received JSON: ' + line);
  };
  const port = {
    readable: null,
    writable: null,
    getInfo: () => ({ usbVendorId: 0x1a86, usbProductId: 0x7523 }),
    async open({ baudRate }) {
      if (!plugged || opened || baudRate !== 115200) throw new DOMException('Failed to open serial port.', 'NetworkError');
      opened = true;
      window.__signals = [];
      port.readable = new ReadableStream({ start: (c) => void (out = c), cancel: () => void (port.readable = out = null) });
      let rest = '';
      port.writable = new WritableStream({
        write(bytes) {
          const all = (rest + new TextDecoder().decode(fits(bytes))).split('\\n');
          rest = all.pop();
          for (const line of all) take(line);
        },
        close: () => void (port.writable = null),
      });
    },
    async setSignals(signals) { window.__signals.push(signals); },
    // As the real one: not while somebody reads or writes.
    async close() {
      if (port.readable?.locked || port.writable?.locked) throw new TypeError('Cannot cancel a locked stream');
      opened = false;
      out = port.readable = port.writable = null;
    },
  };
  // The page that the Android app opens: the same hub, through the app.
  if (${job !== null}) {
    let rest = '';
    const say = (message) => cable.onmessage?.({ data: JSON.stringify(message) });
    const there = () => (out = plugged ? { enqueue: (bytes) => later(() => say({ data: String.fromCharCode(...bytes) })) } : null);
    window.__posted = [];
    const cable = (window.concurrentCable = {
      onmessage: null,
      postMessage(text) {
        const message = JSON.parse(text);
        if (message.write === undefined) window.__posted.push(message);
        if (message.hello) return there(), later(() => say({ job: ${JSON.stringify(job)}, plugged }));
        if (!message.write || !plugged) return;
        const all = (rest + new TextDecoder().decode(fits(Uint8Array.from(message.write, (letter) => letter.charCodeAt(0))))).split('\\n');
        rest = all.pop();
        for (const line of all) take(line);
      },
    });
    window.__plug = (is) => ((plugged = is), there(), say({ plugged }));
    return;
  }
  window.__print = print;
  window.__radioOn = () => ((radio = true), print('Transmitter loop starting'));
  window.__isOpen = () => opened;
  window.__plug = (there) => {
    plugged = there;
    if (!there && out) {
      const gone = out;
      port.readable = out = null;
      gone.error(new DOMException('The device has been lost.', 'NetworkError'));
    }
    for (const fn of listeners[there ? 'connect' : 'disconnect']) fn({ target: port });
  };
  const serial = {
    getPorts: async () => (plugged && localStorage.getItem(LOG + '-granted') ? [port] : []),
    async requestPort({ filters }) {
      window.__filters = filters;
      if (window.__picksNone) throw new DOMException('No port selected by the user.', 'NotFoundError');
      localStorage.setItem(LOG + '-granted', '1');
      return port;
    },
    addEventListener: (type, fn) => listeners[type].push(fn),
  };
  Object.defineProperty(navigator, 'serial', { value: serial, configurable: true });
})();`;
/** What the hub was told, by any tab of this browser. */
export const told = (page) => page.evaluate(() => JSON.parse(localStorage.getItem('test-hub') ?? '[]'));
