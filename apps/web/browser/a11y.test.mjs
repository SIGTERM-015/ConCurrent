import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { expect, it } from 'vitest';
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

const dark = { colorScheme: 'dark' };
// Each layout in each palette. What a nightly adds is on both layouts and in both palettes.
for (const [size, look, nightly] of [
  ['phone', PHONE],
  ['nightly desktop', DESKTOP, true],
  ['nightly phone, dark', { ...PHONE, ...dark }, true],
  ['desktop, dark', { ...DESKTOP, ...dark }],
])
  it(`has no accessibility problem on any screen (${size})`, async () => {
    // Nothing is looked at half way through a transition.
    const options = { ...look, reducedMotion: 'reduce' };
    w.nightly = !!nightly;
    const { space, device } = w.seed();
    w.lend(space, 'vera', { [device.id]: grant });
    w.uses = [{ id: 1, at: new Date().toISOString(), who: 'member', name: 'Vera', app: null, mode: 'shock', intensity: 30, durationMs: 1500 }];
    w.news = [{ version: '1', on: '2026-12-29', news: [{ es: { title: 'USB o Wi-Fi', text: 'Elige por dónde va cada aparato.' }, en: { title: 'USB or Wi-Fi', text: 'Choose the way to each device.' } }] }];
    const page = await open(options);
    await linked(page);
    const found = await problems(page, 'Control');
    const visit = async (where, act) => {
      await act();
      found.push(...(await problems(page, where)));
    };
    const close = () => page.getByRole('button', { name: 'Cerrar', exact: true }).click();
    const button = (name) => page.getByRole('button', { name, exact: true });
    await visit('Modos', () => button('Modo: Vibración').click());
    await visit('Electro', () => button('Electro').click());
    await visit('Vibrar antes', () => choose(page.getByLabel('Vibrar antes'), 'Cada descarga'));
    await visit('Vibrar antes, la lista', () => page.getByRole('button', { name: /^Vibrar antes/ }).click());
    await page.keyboard.press('Escape');
    for (const touch of ['Anillos', 'Toque', 'Azar', 'Ritmo']) await visit(touch, () => button(touch).click());
    await visit('Cuenta', () => button('Tu cuenta, hay novedades').click());
    const to = (name) => page.getByRole('link', { name }).first().click();
    await visit('Perfil', () => to(/^Perfil/));
    await to('Tu cuenta');
    await visit('Aspecto', () => to(/^Aspecto/));
    await to('Tu cuenta');
    await visit('Accesibilidad', () => to(/^Accesibilidad/));
    await to('Tu cuenta');
    await visit('Novedades', () => to('Novedades'));
    await visit('Acceso', () => button('Acceso').click());
    await visit('Una persona', () => to(/^Vera/));
    await visit('Avisar', () => to(/^Avisar al ponérmelo/));
    await visit('Permisos', () => page.goto(`${w.origin}/#/access/person/vera/${device.id}`));
    await visit('Más ajustes', () => page.getByText('Más ajustes').click());
    await visit('Una lista', () => page.getByRole('combobox', { name: 'Tiempo máximo seguido' }).click());
    await page.keyboard.press('Escape');
    await visit('Un mes', () => page.getByRole('button', { name: /^Caduca/ }).click());
    await page.keyboard.press('Escape');
    await visit('Permisos generales', () => page.goto(`${w.origin}/#/access/person/vera/general/${space.id}`));
    w.devices.push({ ...device, id: 'second', name: 'Banda' });
    await page.goto(w.origin + '/#/access');
    await page.reload();
    await visit('Invitar', () => to('Invitar'));
    await visit('Invitar, aparatos', () => page.getByRole('button', { name: /^Una persona/ }).click());
    await page.getByLabel('Todos').check();
    await visit('Invitar, nombre', () => button('Seguir').click());
    await page.getByLabel('Su nombre').fill('Leo');
    await visit('Invitar, permisos', () => button('Seguir').click());
    await visit('Un enlace', async () => {
      await button('Crear enlace').click();
      await page.getByRole('heading', { name: 'Leo', level: 1 }).waitFor();
    });
    await visit('Enlaces', () => to('Acceso'));
    w.keyOf(device.id, { id: 'b1', userId: 'vera', name: 'Widget', cable: false });
    w.lend(space, 'webhook:h1', { [device.id]: grant }, { name: 'Donaciones' });
    const program = (id, more) => ({ id, name: id, returnsTo: 'lights.example', modes: ['vibrate'], userId: 'ada', grants: { [device.id]: grant, second: { ...grant, paused: true } }, ...more });
    w.integrations.push(program('Luces'), program('Asistente', { mcp: true }));
    await page.reload();
    await visit('Integraciones, plegado', () => page.getByRole('button', { name: 'Integraciones 4', expanded: false }).waitFor());
    await visit('Integraciones', () => page.getByRole('button', { name: /^Integraciones/ }).click());
    await visit('Un programa', () => to(/^Luces/));
    await visit('Un programa, un aparato', () => to(/^Collar/));
    await visit('Nueva clave', () => page.goto(`${w.origin}/#/access/key`));
    await page.getByLabel('Todos').check();
    await visit('Nueva clave, nombre', () => button('Seguir').click());
    await visit('Nueva clave, permisos', () => button('Seguir').click());
    await visit('Una clave', async () => {
      await button('Crear clave').click();
      await page.getByRole('heading', { name: 'Clave de API', level: 1 }).waitFor();
    });
    w.devices.pop();
    w.keys = [];
    await page.goto(w.origin + '/');
    await page.reload();
    await visit('Historial', async () => {
      await button('Control').click();
      await page.getByRole('link', { name: 'Historial', exact: true }).click();
      await page.getByText('Vera').waitFor();
    });
    await visit('Ruleta', async () => {
      await button('Control').click();
      await button('Juegos').click();
    });
    await visit('Adivina', () => button('Adivina').click());
    await visit('Adivina, la respuesta', async () => {
      await page.locator('.touch').click();
      await page.getByRole('group', { name: 'Tu respuesta' }).waitFor();
    });
    await visit('Aparatos', () => button('Aparatos').click());
    expect(await page.title()).toBe('Aparatos · ConCurrent');
    await visit('Un aparato', () => to(/^Collar/));
    await visit('Nombre', () => to('Cambiar el nombre'));
    await visit('Conexión de un aparato', () => page.goto(`${w.origin}/#/devices/${device.id}/connection`));
    await visit('Añadir', () => page.goto(`${w.origin}/#/devices/add`));
    await visit('Añadir, invitación', () => to('Invitación'));
    await visit('Añadir, OpenShock', () => page.goto(`${w.origin}/#/devices/add/openshock`));
    await visit('Añadir, otro servidor', () => page.goto(`${w.origin}/#/devices/add/openshock/server`));
    await visit('Añadir, cuentas', () => page.goto(`${w.origin}/#/devices/add/pishock/wifi`));
    await visit('Añadir, shocker', async () => {
      await page.getByRole('button', { name: /^Casa/ }).click();
      await page.getByRole('button', { name: /^Collar azul/ }).waitFor();
    });
    await visit('Añadir, nombre', () => page.getByRole('button', { name: /^Collar azul/ }).click());
    await visit('Puesto', async () => {
      await button('Control').click();
      await page.locator('button.link').click();
    });
    await visit('En pausa', () => page.getByRole('button', { name: /^Pausar 10 min/ }).click());
    await visit('Quitado', async () => {
      await page.locator('button.link').click();
      await page.getByRole('button', { name: /^Me lo quito/ }).click();
    });
    await visit('Botón', () => page.goto(w.origin + '/?button'));
    await visit('Cable', async () => {
      await page.goto(w.origin + '/?cable=nonce-of-the-cable&hub=Next&shockers=420,421&phone=Pixel');
      await page.getByRole('heading', { name: 'PiShock Next' }).waitFor();
    });
    // Both ways, and the hub on the USB of a computer.
    w.devices[0].online = true;
    w.devices[0].usb = true;
    w.keyOf(device.id);
    w.devices[0].worn = true;
    await visit('Dos vías', async () => {
      await page.goto(w.origin + '/');
      await page.locator('.name button').waitFor();
    });
    await visit('Conexión', () => page.locator('.name button').click());
    await close();
    w.devices.push({ ...device, id: 'open', name: 'Banda', kind: 'openshock', radio: null });
    // Several of the owner, and one of somebody else with a lower cap.
    w.spaces.push({ id: 'theirs', name: 'Leo', ownerId: 'leo' });
    w.devices.push({ ...device, id: 'hers', name: 'Pulsera', spaceId: 'theirs' });
    w.lend({ id: 'theirs' }, 'leo');
    w.lend({ id: 'theirs' }, 'ada', { hers: grant });
    await page.reload();
    await linked(page);
    await visit('Aparatos, desde el nombre', () => page.locator('.name button').click());
    await visit('A la vez', () => page.getByRole('button', { name: /^A la vez/ }).click());
    await visit('Varios a la vez', async () => {
      await page.getByRole('checkbox', { name: 'Pulsera' }).check();
      await page.getByRole('button', { name: 'Listo' }).click();
      await page.locator('.each').waitFor();
    });
    await visit('Puestos', () => page.locator('button.link').click());
    await close();
    w.devices = w.devices.filter((d) => d.id !== 'hers');
    const computer = await open(options, { path: '/#/devices', init: usbHub({ firmware: 'openshock' }) });
    const step = async (where, act) => {
      await act();
      found.push(...(await problems(computer, where)));
    };
    await step('Las dos conexiones', async () => {
      await computer.goto(`${w.origin}/#/devices/${device.id}/connection`);
      await computer.getByText('Pixel 9').waitFor();
    });
    await step('USB, OpenShock', async () => {
      await computer.goto(`${w.origin}/#/devices/add/openshock`);
      await computer.getByRole('link', { name: 'USB' }).click();
      await computer.getByRole('checkbox', { name: /Banda/ }).check();
    });
    await step('Emparejar', async () => {
      await computer.getByRole('button', { name: 'Activar USB' }).click();
      await computer.getByRole('heading', { name: 'Emparejar Banda', level: 1 }).waitFor();
    });
    await step('Escribir el número', () => computer.getByRole('button', { name: 'Escribir el número' }).click());
    await step('Los modelos', () => computer.getByRole('combobox', { name: 'Modelo' }).click());
    await computer.keyboard.press('Escape');
    await step('USB, este ordenador', async () => {
      await computer.getByLabel('Número').fill('7');
      await computer.getByRole('button', { name: 'Guardar' }).click();
      await computer.getByLabel('Número').waitFor({ state: 'detached' });
      await computer.goto(`${w.origin}/#/devices/open/connection`);
      await computer.locator('.row [role="status"]', { hasText: 'Conectado' }).waitFor();
    });
    await step('ConCurrent Bridge', async () => {
      await computer.goto(`${w.origin}/#/devices/add/openshock/hub`);
      await computer.getByLabel('Red Wi-Fi').waitFor();
    });
    await step('ConCurrent Bridge, los aparatos', async () => {
      await computer.getByLabel('Red Wi-Fi').fill('Casa ñ');
      await computer.getByLabel('Contraseña').fill('contraseña "1"');
      await computer.getByRole('button', { name: 'Conectar' }).click();
      await computer.getByRole('checkbox', { name: 'Banda' }).waitFor();
    });
    await step('ConCurrent Bridge, los hubs', async () => {
      await computer.goto(`${w.origin}/#/devices/add/openshock/hub`);
      await computer.getByText('Conectado · Sin aparatos').waitFor();
    });
    const nobody = await open(options, { user: 'leo' });
    await nobody.getByRole('heading', { level: 1 }).waitFor();
    found.push(...(await problems(nobody, 'Bienvenida')));
    await nobody.goto(w.origin + '/?cable=nonce-of-the-cable&hub=Next&shockers=420&phone=Pixel');
    await nobody.getByLabel('Nombre').waitFor();
    found.push(...(await problems(nobody, 'Cable, sin aparatos')));
    w.invitations.set('AAAA-BBBB-CCCC', { kind: 'member', name: 'Leo', grant, devices: [device.id] });
    await nobody.goto(w.origin + '/g/AAAA-BBBB-CCCC');
    await nobody.getByRole('button', { name: 'Aceptar' }).waitFor();
    found.push(...(await problems(nobody, 'Aceptar una invitación')));
    const out = await open(options, { user: null });
    await out.getByRole('heading', { name: 'Entra' }).waitFor();
    found.push(...(await problems(out, 'Entrar')));
    const offline = await open(options, { user: null, init: hubApp() });
    await linked(offline);
    found.push(...(await problems(offline, 'Modo offline')));
    await offline.getByRole('button', { name: 'Ajustes' }).click();
    found.push(...(await problems(offline, 'Modo offline, ajustes')));
    await offline.getByRole('link', { name: 'Control' }).click();
    await offline.evaluate(() => window.__online(false));
    await offline.locator('.stamp', { hasText: 'Apagado' }).waitFor();
    found.push(...(await problems(offline, 'Modo offline, sin el hub')));
    expect([...new Set(found)]).toEqual([]);
  }, 60_000);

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
