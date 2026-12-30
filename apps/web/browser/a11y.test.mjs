import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { describe, expect, it } from 'vitest';
import { DESKTOP, PHONE, w, open, hubApp, linked, shot, until, usbHub, choose, lent, fits, focused } from './harness.mjs';

const axe = readFileSync(createRequire(import.meta.url).resolve('axe-core/axe.min.js'), 'utf8');
const screenOf = (page) => page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(() => done(document.body.innerHTML)))));
/** Waits until the page has every answer that it asked for, and draws nothing new. */
async function settled(page) {
  let before;
  await expect.poll(async () => {
    const now = await screenOf(page);
    const still = now === before && !/Cargando/.test(now) && w.requests.every((r) => r.status || r.method === 'LIVE' || !r.path.startsWith('/api/'));
    before = now;
    return still;
  }, { timeout: 5000, interval: 10, message: 'the page goes on changing' }).toBe(true);
}
/** What the WCAG 2.2 AA rules and axe's best practices find on the page as it is now, one line each. */
async function problems(page, where) {
  await settled(page);
  if (!(await page.evaluate(() => 'axe' in window))) await page.evaluate(axe);
  const found = await page.evaluate(() =>
    window.axe.run(document, { runOnly: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa', 'best-practice'] }).then(({ violations }) =>
      violations.flatMap((v) => v.nodes.map((n) => `${v.id}: ${n.target.join(' ')} ${n.any[0]?.message ?? n.failureSummary}`)),
    ),
  );
  return found.map((line) => `${where} · ${line}`);
}
const grant = lent({ sound: true, maxDuration: 5, games: true });
const NEWS = [{ version: '1', on: '2026-12-29', news: [{ es: { title: 'USB o Wi-Fi', text: 'Elige por dónde va cada aparato.' }, en: { title: 'USB or Wi-Fi', text: 'Choose the way to each device.' } }] }];
/** A browser that could use a band. */
const BLUETOOTH = "Object.defineProperty(navigator, 'bluetooth', { value: {}, configurable: true });";

/**
 * Looks at one screen after another. One that does not open is noted like any other problem, and the page opens again, so that the
 * next one does not find what that one left. `to` goes to an address of the app, which needs nothing from the screen before.
 */
function tour(options, found) {
  return async (path, more) => {
    const page = await open(options, { path, ...more });
    const look = async (where, act = () => {}) => {
      try {
        await act();
        found.push(...(await problems(page, where)));
      } catch (error) {
        found.push(`${where} · did not open: ${error.message.split('\n')[0]}`);
        await page.goto(w.origin + path).catch(() => {});
        await page.reload().catch(() => {});
      }
    };
    return {
      page,
      look,
      to: (where, at) => look(where, () => page.goto(`${w.origin}/#/${at}`)),
      button: (name) => page.getByRole('button', { name, exact: typeof name === 'string' }),
      link: (name) => page.getByRole('link', { name }).first(),
    };
  };
}

/** Each chapter begins from nothing, so that none needs the one before. `visit` opens a page and says how to look at it. */
const CHAPTERS = {
  async 'Control and the account'(visit, { space, device }) {
    w.lend(space, 'vera', { [device.id]: grant });
    w.news = NEWS;
    const { page, look, to, button } = await visit('/', { init: BLUETOOTH });
    await look('Control', () => linked(page));
    await look('Modos', () => button('Modo: Vibración').click());
    const shock = async () => {
      if (await button('Modo: Electro').count()) return;
      if (!(await button('Electro').isVisible())) await button('Modo: Vibración').click();
      await button('Electro').click();
    };
    await look('Electro', shock);
    await look('Vibrar antes', async () => (await shock(), await choose(page.getByLabel('Vibrar antes'), 'Cada descarga')));
    await look('Vibrar antes, la lista', async () => (await shock(), await button(/^Vibrar antes/).click()));
    await page.keyboard.press('Escape');
    for (const touch of ['Anillos', 'Toque', 'Azar', 'Ritmo', 'Corazón']) await look(touch, () => button(touch).click());
    await look('Cuenta', () => button('Tu cuenta, hay novedades').click());
    await to('Perfil', 'account/profile');
    await to('Aspecto', 'account/appearance');
    await to('Accesibilidad', 'account/accessibility');
    await to('Novedades', 'account/news');
  },
  async 'Access'(visit, { space, device }) {
    w.lend(space, 'vera', { [device.id]: grant });
    const { page, look, to, button } = await visit('/#/access');
    await look('Acceso', () => page.getByRole('link', { name: /^Vera/ }).waitFor());
    await to('Una persona', 'access/person/vera');
    await to('Avisar', 'access/person/vera/tell');
    const permissions = `access/person/vera/${device.id}`;
    await to('Permisos', permissions);
    const more = async () => {
      await page.goto(`${w.origin}/#/${permissions}`);
      if (!(await page.getByRole('combobox', { name: 'Tiempo máximo seguido' }).isVisible())) await page.getByText('Más ajustes').click();
    };
    await look('Más ajustes', more);
    await look('Una lista', async () => (await more(), await page.getByRole('combobox', { name: 'Tiempo máximo seguido' }).click()));
    await page.keyboard.press('Escape');
    await look('Un mes', async () => (await more(), await button(/^Caduca/).click()));
    await page.keyboard.press('Escape');
    await to('Permisos generales', `access/person/vera/general/${space.id}`);
  },
  async 'Inviting'(visit, { space, device }) {
    w.lend(space, 'vera', { [device.id]: grant });
    w.devices.push({ ...device, id: 'second', name: 'Banda' });
    const { page, look, to, button } = await visit('/#/access/invite');
    const next = () => button('Seguir').click();
    await look('Invitar', () => button(/^Una persona/).waitFor());
    await look('Invitar, aparatos', () => button(/^Una persona/).click());
    await look('Invitar, nombre', async () => (await page.getByLabel('Todos').check(), await next()));
    await look('Invitar, permisos', async () => (await page.getByLabel('Su nombre').fill('Leo'), await next()));
    await look('Un enlace', async () => {
      await button('Crear enlace').click();
      await page.getByRole('heading', { name: 'Leo', level: 1 }).waitFor();
    });
    await to('Enlaces', 'access');
  },
  async 'Integrations'(visit, { space, device }) {
    w.devices.push({ ...device, id: 'second', name: 'Banda' });
    w.lend(space, 'vera', { [device.id]: grant });
    w.keyOf(device.id, { id: 'b1', userId: 'vera', name: 'Widget', cable: false });
    w.lend(space, 'webhook:h1', { [device.id]: grant }, { name: 'Donaciones' });
    const program = (id, name, more) => ({ id, name, returnsTo: 'lights.example', modes: ['vibrate'], userId: 'ada', grants: { [device.id]: grant, second: { ...grant, paused: true } }, ...more });
    w.integrations.push(program('lights', 'Luces'), program('assistant', 'Asistente', { mcp: true }));
    const { page, look, to, button, link } = await visit('/#/access');
    await look('Integraciones, plegado', () => page.getByRole('button', { name: 'Integraciones 4', expanded: false }).waitFor());
    await look('Integraciones', () => button(/^Integraciones/).click());
    await to('Un programa', 'access/program/lights');
    await look('Un programa, un aparato', () => link(/^Collar/).click());
    await to('Nueva clave', 'access/key');
    await look('Nueva clave, nombre', async () => (await page.getByLabel('Todos').check(), await button('Seguir').click()));
    await look('Nueva clave, permisos', () => button('Seguir').click());
    await look('Una clave', async () => {
      await button('Crear clave').click();
      await page.getByRole('heading', { name: 'Clave de API', level: 1 }).waitFor();
    });
  },
  async 'History, games and devices'(visit, { space, device }) {
    w.lend(space, 'vera', { [device.id]: grant });
    w.uses = [{ id: 1, at: new Date().toISOString(), who: 'member', name: 'Vera', app: null, mode: 'shock', intensity: 30, durationMs: 1500 }];
    const { page, look, to, button } = await visit('/#/control/history');
    await look('Historial', () => page.getByText('Vera').waitFor());
    const games = async () => (await button('Control').click(), await button('Juegos').click());
    await look('Ruleta', games);
    await look('Adivina', async () => (await games(), await button('Adivina').click()));
    await look('Adivina, la respuesta', async () => {
      await games();
      await button('Adivina').click();
      await page.locator('.touch').click();
      await page.getByRole('group', { name: 'Tu respuesta' }).waitFor();
    });
    await look('Aparatos', () => button('Aparatos').click());
    await to('Un aparato', `devices/${device.id}`);
    await to('Nombre', `devices/${device.id}/name`);
    await to('Conexión de un aparato', `devices/${device.id}/connection`);
    await to('Añadir', 'devices/add');
    await to('Añadir, invitación', 'devices/add/invitation');
    await to('Añadir, OpenShock', 'devices/add/openshock');
    await to('Añadir, otro servidor', 'devices/add/openshock/server');
    await to('Añadir, cuentas', 'devices/add/pishock/wifi');
    await look('Añadir, shocker', async () => {
      await button(/^Casa/).click();
      await button(/^Collar azul/).waitFor();
    });
    await look('Añadir, nombre', () => button(/^Collar azul/).click());
  },
  async 'Worn, and two ways'(visit, { space, device }) {
    w.lend(space, 'vera', { [device.id]: grant });
    const { page, look, button } = await visit('/');
    const light = page.locator('button.link');
    await look('Puesto', () => light.click());
    await look('En pausa', () => button(/^Pausar 10 min/).click());
    await look('Quitado', async () => (await light.click(), await button(/^Me lo quito/).click()));
    await look('Botón', () => page.goto(w.origin + '/?button'));
    await look('Cable', async () => {
      await page.goto(w.origin + '/?cable=nonce-of-the-cable&hub=Next&shockers=420,421&phone=Pixel');
      await page.getByRole('heading', { name: 'PiShock Next' }).waitFor();
    });
    // Both ways to the device.
    Object.assign(w.devices[0], { online: true, usb: true, worn: true });
    w.keyOf(device.id);
    const name = page.locator('.name button');
    await look('Dos vías', async () => (await page.goto(w.origin + '/'), await name.waitFor()));
    await look('Conexión', async () => (await name.click(), await button('Cerrar').waitFor()));
    // Several of the owner, and one of somebody else with a lower cap.
    w.devices.push({ ...device, id: 'open', name: 'Banda', kind: 'openshock', radio: null });
    w.spaces.push({ id: 'theirs', name: 'Leo', ownerId: 'leo' });
    w.devices.push({ ...device, id: 'hers', name: 'Pulsera', spaceId: 'theirs' });
    w.lend({ id: 'theirs' }, 'leo');
    w.lend({ id: 'theirs' }, 'ada', { hers: grant });
    await look('Aparatos, desde el nombre', async () => (await page.reload(), await linked(page), await name.click()));
    await look('A la vez', () => button(/^A la vez/).click());
    await look('Varios a la vez', async () => {
      await page.getByRole('checkbox', { name: 'Pulsera' }).check();
      await button('Listo').click();
      await page.locator('.each').waitFor();
    });
    await look('Puestos', async () => (await light.click(), await button('Cerrar').waitFor()));
  },
  async 'The hub on the USB of a computer'(visit, { device }) {
    Object.assign(w.devices[0], { online: true, usb: true });
    w.keyOf(device.id);
    w.devices.push({ ...device, id: 'open', name: 'Banda', kind: 'openshock', radio: null });
    const { page, look, to, button } = await visit(`/#/devices/${device.id}/connection`, { init: usbHub({ firmware: 'openshock' }) });
    await look('Las dos conexiones', () => page.getByText('Pixel 9').waitFor());
    await look('USB, OpenShock', async () => {
      await page.goto(`${w.origin}/#/devices/add/openshock`);
      await page.getByRole('link', { name: 'USB' }).click();
      await page.getByRole('checkbox', { name: /Banda/ }).check();
    });
    await look('Emparejar', async () => {
      await button('Activar USB').click();
      await page.getByRole('heading', { name: 'Emparejar Banda', level: 1 }).waitFor();
    });
    await look('Escribir el número', () => button('Escribir el número').click());
    await look('Los modelos', () => page.getByRole('combobox', { name: 'Modelo' }).click());
    await page.keyboard.press('Escape');
    await look('USB, este ordenador', async () => {
      await page.getByLabel('Número').fill('7');
      await button('Guardar').click();
      await page.getByLabel('Número').waitFor({ state: 'detached' });
      await page.goto(`${w.origin}/#/devices/open/connection`);
      await page.locator('.row [role="status"]', { hasText: 'Conectado' }).waitFor();
    });
    const bridge = 'devices/add/openshock/hub';
    await look('ConCurrent Bridge', async () => (await page.goto(`${w.origin}/#/${bridge}`), await page.getByLabel('Red Wi-Fi').waitFor()));
    await look('ConCurrent Bridge, los aparatos', async () => {
      await page.getByLabel('Red Wi-Fi').fill('Casa ñ');
      await page.getByLabel('Contraseña').fill('contraseña "1"');
      await button('Conectar').click();
      await page.getByRole('checkbox', { name: 'Banda' }).waitFor();
    });
    await look('ConCurrent Bridge, los hubs', async () => (await page.goto(`${w.origin}/#/${bridge}`), await page.getByText('Conectado · Sin aparatos').waitFor()));
  },
  async 'Without a device, without an account and without a server'(visit, { device }) {
    w.contact = 'us@example.test';
    const nobody = await visit('/', { user: 'leo' });
    await nobody.look('Bienvenida', () => nobody.page.getByRole('heading', { level: 1 }).waitFor());
    await nobody.look('Cable, sin aparatos', async () => {
      await nobody.page.goto(w.origin + '/?cable=nonce-of-the-cable&hub=Next&shockers=420&phone=Pixel');
      await nobody.page.getByLabel('Nombre').waitFor();
    });
    w.invitations.set('AAAA-BBBB-CCCC', { kind: 'member', name: 'Leo', grant, devices: [device.id] });
    await nobody.look('Aceptar una invitación', async () => {
      await nobody.page.goto(w.origin + '/g/AAAA-BBBB-CCCC');
      await nobody.button('Aceptar').waitFor();
    });
    const out = await visit('/', { user: null });
    await out.look('Entrar', () => out.page.getByRole('heading', { name: 'Entra' }).waitFor());
    for (const [at, title] of [['privacy', 'Privacidad'], ['terms', 'Condiciones']])
      await out.look(title, async () => {
        await out.page.goto(`${w.origin}/${at}`);
        await out.page.getByRole('heading', { name: title, level: 1 }).waitFor();
      });
    const offline = await visit('/', { user: null, init: hubApp() });
    await offline.look('Modo offline', () => linked(offline.page));
    await offline.look('Modo offline, ajustes', () => offline.button('Ajustes').click());
    await offline.look('Modo offline, sin el hub', async () => {
      await offline.page.goto(w.origin + '/#/');
      await linked(offline.page);
      await offline.page.evaluate(() => window.__online(false));
      await offline.page.locator('.stamp', { hasText: 'Apagado' }).waitFor();
    });
  },
};

const dark = { colorScheme: 'dark' };
// Each layout in each palette. What a nightly adds is on both layouts and in both palettes.
describe.each([
  ['phone', PHONE],
  ['nightly desktop', DESKTOP, true],
  ['nightly phone, dark', { ...PHONE, ...dark }, true],
  ['desktop, dark', { ...DESKTOP, ...dark }],
])('has no accessibility problem on any screen (%s)', (_, look, nightly) => {
  it.each(Object.entries(CHAPTERS))('%s', async (_, chapter) => {
    w.nightly = !!nightly;
    const found = [];
    // Nothing is looked at half way through a transition.
    await chapter(tour({ ...look, reducedMotion: 'reduce' }, found), w.seed());
    expect([...new Set(found)]).toEqual([]);
    // As long as it takes when none of its screens opens.
  }, 120_000);
});

it('fits the narrowest screen, which is also a page zoomed to 400 %', async () => {
  w.seed();
  const page = await open({ viewport: { width: 320, height: 568 }, deviceScaleFactor: 2, hasTouch: true, isMobile: true });
  await linked(page);
  for (const name of ['Control', 'Acceso', 'Aparatos']) {
    await page.getByRole('button', { name, exact: true }).click();
    await fits(page, name);
  }
});

it('comes back by itself when the network does', async () => {
  w.seed();
  const page = await open(PHONE, { block: 'allow' });
  await linked(page);
  await page.evaluate(() => navigator.serviceWorker.ready);
  await until(() => page.evaluate(() => navigator.serviceWorker.controller !== null));
  await page.context().setOffline(true);
  await page.reload();
  await page.getByText('Sin conexión').first().waitFor();
  await shot(page, 'offline-page-phone');
  await page.context().setOffline(false);
  await linked(page);
});

it('comes back at once also when the network does just as the page says that there is none', async () => {
  w.seed();
  // Before anything else runs, and so before the page is painted.
  const init = `(() => {
    const real = window.fetch;
    let down = true;
    window.fetch = (...all) => (down ? Promise.reject(new TypeError('Failed to fetch')) : real(...all));
    new MutationObserver(() => {
      if (!down || !document.body?.textContent.includes('Sin conexión')) return;
      down = false;
      dispatchEvent(new Event('online'));
    }).observe(document, { childList: true, subtree: true });
  })();`;
  const page = await open(PHONE, { init });
  // By itself it tries every five seconds.
  await page.locator('.link', { hasText: 'Puesto' }).waitFor({ timeout: 3000 });
});

it('says which screen it is, and puts who uses a keyboard at its heading, on going in and on coming back', async () => {
  const { space, device } = w.seed();
  w.lend(space, 'vera', { [device.id]: lent({ maxIntensity: 20 }) });
  const page = await open(DESKTOP, { path: '/#/access' });
  const at = async (title) => {
    await until(async () => (await page.title()) === `${title} · ConCurrent`, title);
    await until(() => page.evaluate((text) => document.activeElement?.tagName === 'H1' && document.activeElement.textContent === text, title), `focus on ${title}`);
  };
  const enter = async (name) => {
    await page.getByRole('link', { name }).focus();
    await page.keyboard.press('Enter');
  };
  await page.getByRole('link', { name: /^Vera/ }).waitFor();
  expect(await page.title()).toBe('Acceso · ConCurrent');
  // Nobody went anywhere yet, so the focus is where the browser puts it.
  expect(await page.evaluate(() => document.activeElement === document.body)).toBe(true);
  await enter(/^Vera/);
  await at('Vera');
  await enter(/^Collar/);
  await at('Collar');
  await page.goBack();
  await at('Vera');
  await enter('Acceso');
  await at('Acceso');
  // Whoever goes on from the tabs stays on them.
  const tab = page.locator('.nav button', { hasText: 'Aparatos' });
  await tab.focus();
  await page.keyboard.press('Enter');
  await until(async () => (await page.title()) === 'Aparatos · ConCurrent');
  await focused(tab);
});
