import { expect, it } from 'vitest';
import { PHONE, linked, open, shot, usbHub, w, lent, fits } from './harness.mjs';

const ENGLISH = { locale: 'en-GB' };
const grant = lent({ sound: true, maxDuration: 5, games: true });
const connected = (page) => page.locator('.link', { hasText: 'Worn' }).waitFor();
/** Letters and words that only the Spanish texts have, in what is read and in what is said aloud. */
const spanish = (page) =>
  page.evaluate(() => {
    const said = [...document.querySelectorAll('[aria-label], [placeholder], [aria-valuetext]')].flatMap((el) => ['aria-label', 'placeholder', 'aria-valuetext'].map((name) => el.getAttribute(name) ?? ''));
    const lines = [...document.body.innerText.split('\n'), ...said].map((line) => line.replace('Español', ''));
    return lines.filter((line) => /[áéíóúñ¿¡«»]|\b(de|el|la|los|las|que|con|sin|para|por|una?|tu|su|en|hasta|desde|nivel|toca|aparatos?)\b| %/i.test(line));
  });

it('has every screen in English', async () => {
  const { space, device } = w.seed();
  w.lend(space, 'vera', { [device.id]: grant });
  const page = await open({ ...PHONE, ...ENGLISH });
  await connected(page);
  expect(await page.locator('html').getAttribute('lang')).toBe('en');
  const found = {};
  const look = async (where, act) => {
    await act?.();
    await page.waitForTimeout(100);
    await shot(page, `en-${where}`);
    for (const line of await spanish(page)) (found[where] ??= []).push(line);
  };
  const button = (name) => page.getByRole('button', { name, exact: true }).first();
  const close = () => button('Close').click();
  await look('control');
  await look('modes', () => page.getByRole('button', { name: 'Mode: Vibration' }).click());
  await look('shock', () => button('Shock').click());
  for (const touch of ['Rings', 'Tap', 'Random', 'Rhythm', 'Games']) await look(touch, () => button(touch).click());
  await look('guess', () => button('Guess').click());
  await look('answer', async () => {
    await page.locator('.touch').click();
    await page.getByRole('group', { name: 'Your answer' }).waitFor();
  });
  await look('account', () => button('Your account').click());
  await look('profile', () => page.getByRole('link', { name: /^Profile/ }).click());
  await look('appearance', () => page.goto(`${w.origin}/#/account/appearance`));
  await look('accessibility', () => page.goto(`${w.origin}/#/account/accessibility`));
  await button('Control').click();
  await look('worn', () => page.locator('button.link').click());
  await look('paused', () => page.getByRole('button', { name: /^Pause 10 min/ }).click());
  await look('paused-sheet', () => page.locator('button.link').click());
  await look('not-worn', () => page.getByRole('button', { name: /^Take it off/ }).click());
  await button("I'm wearing it").click();
  await connected(page);
  await look('history', async () => {
    await page.getByRole('link', { name: 'History', exact: true }).click();
    await page.getByText('Nobody has used it yet.').waitFor();
  });
  await look('access', () => button('Access').click());
  const to = (name) => page.getByRole('link', { name }).first().click();
  await look('person', () => to(/^Vera/));
  await look('told', () => to(/^Tell them/));
  await page.goBack();
  await look('permission', () => to(/^Collar/));
  await look('limits', () => page.getByText('More settings').click());
  await look('general', () => page.goto(`${w.origin}/#/access/person/vera/general/${space.id}`));
  await look('device-warn', () => page.goto(`${w.origin}/#/devices/${device.id}`));
  // Two devices, so that every step is there.
  w.devices.push({ ...device, id: 'second', name: 'Band' });
  await page.goto(`${w.origin}/#/access`);
  await page.reload();
  await look('invite', () => to('Invite'));
  await look('invite-devices', () => page.getByRole('button', { name: /^One person/ }).click());
  await page.getByLabel('All').check();
  await look('invite-name', () => button('Next').click());
  await page.getByLabel('Their name').fill('Leo');
  await look('invite-permissions', () => button('Next').click());
  await look('link', () => button('Create link').click());
  await page.getByRole('heading', { name: 'Leo', level: 1 }).waitFor();
  await look('links', () => to('Access'));
  w.devices.pop();
  await page.reload();
  await look('integrations', () => page.goto(`${w.origin}/#/access/integrations`));
  await look('key-name', () => to('Create key'));
  await look('key', () => button('Next').click());
  await look('key-made', () => button('Create key').click());
  await page.getByLabel('MCP address, for an AI', { exact: true }).waitFor();
  await look('devices', () => button('Devices').click());
  await look('device', () => to(/^Collar/));
  await look('name', () => to('Name'));
  await look('connection', () => page.goto(`${w.origin}/#/devices/${device.id}/connection`));
  await look('new', () => page.goto(`${w.origin}/#/devices/add`));
  await look('invitation', () => to('Invitation'));
  await look('openshock', () => page.goto(`${w.origin}/#/devices/add/openshock/server`));
  await look('account', () => page.goto(`${w.origin}/#/devices/add/pishock/wifi`));
  w.shockers = w.shockers.map((one) => ({ ...one, name: one.shared ? 'Band (Ines)' : 'Leg' }));
  await look('shocker', () => page.getByRole('button', { name: /^Casa/ }).click());
  await page.getByText('Yours').first().waitFor();
  await page.getByRole('button', { name: /^Leg/ }).first().click();
  await look('new-name');
  await look('button', () => page.goto(w.origin + '/?button'));
  const nobody = await open({ ...PHONE, ...ENGLISH }, { user: 'leo' });
  await nobody.getByText('What will you control?').waitFor();
  found.welcome = await spanish(nobody);
  await shot(nobody, 'en-welcome');
  w.invitations.set('AAAA-BBBB-CCCC', { kind: 'member', name: 'Leo', grant: lent(), devices: [w.devices[0].id] });
  await nobody.goto(w.origin + '/g/AAAA-BBBB-CCCC');
  await nobody.getByRole('button', { name: 'Accept' }).waitFor();
  found.accept = await spanish(nobody);
  await shot(nobody, 'en-accept');
  const out = await open({ ...PHONE, ...ENGLISH }, { user: null });
  await out.getByRole('heading', { name: 'Sign in' }).waitFor();
  // The form is Clerk's, and here a stand-in.
  found.signin = (await spanish(out)).filter((line) => line !== 'Formulario de Clerk');
  await shot(out, 'en-signin');
  expect(found).toEqual({ welcome: [], accept: [], signin: [] });
}, 60_000);

it('has the ways and the USB of a computer in English', async () => {
  const { device } = w.seed({ online: true, usb: false });
  w.keyOf(device.id);
  w.devices.push({ ...device, id: 'open', name: 'Band', kind: 'openshock', radio: null, usb: undefined });
  const found = [];
  const look = async (page, where) => {
    await page.waitForTimeout(100);
    await shot(page, `en-${where}`);
    found.push(...(await spanish(page)).map((line) => `${where}: ${line}`));
  };
  const phone = await open({ ...PHONE, ...ENGLISH });
  await phone.locator('.name button').click();
  await look(phone, 'choose');
  await phone.getByRole('button', { name: 'At the same time None' }).click();
  await look(phone, 'along');
  await phone.getByRole('checkbox', { name: 'Band' }).check();
  await phone.getByRole('button', { name: 'Devices' }).last().click();
  await phone.getByRole('button', { name: 'Connection Wi-Fi' }).click();
  await phone.getByText('Switch if it fails').waitFor();
  await look(phone, 'ways');
  await phone.getByRole('button', { name: 'Done' }).click();
  await phone.locator('.name', { hasText: 'Band' }).waitFor();
  await phone.locator('button.link').click();
  await phone.getByRole('group', { name: 'Worn' }).waitFor();
  await look(phone, 'several-worn');
  const computer = await open({ ...ENGLISH, viewport: { width: 1200, height: 900 } }, { path: '/#/devices', init: usbHub({ firmware: 'openshock' }) });
  await computer.goto(`${w.origin}/#/devices/${device.id}/connection`);
  await computer.getByText('Pixel 9').waitFor();
  await look(computer, 'usb-device');
  await computer.goto(`${w.origin}/#/devices/open/connection`);
  await computer.getByRole('link', { name: 'Add' }).click();
  await computer.getByRole('link', { name: 'USB' }).click();
  await computer.getByRole('button', { name: 'Turn USB on' }).waitFor();
  await look(computer, 'usb-set-up');
  await computer.getByRole('button', { name: 'Turn USB on' }).click();
  await computer.getByRole('heading', { name: /^Pair / }).waitFor();
  await look(computer, 'pair');
  await computer.getByRole('button', { name: 'Pair' }).click();
  await computer.getByRole('heading', { name: 'Did it vibrate?' }).waitFor({ timeout: 10_000 });
  await look(computer, 'pair-felt');
  await computer.getByRole('button', { name: 'No' }).click();
  await computer.getByRole('button', { name: 'Type the number' }).click();
  await computer.getByLabel('Number').fill('7');
  await look(computer, 'pair-number');
  await computer.getByRole('button', { name: 'Save' }).click();
  await computer.locator('.link', { hasText: 'Worn' }).waitFor();
  await computer.goto(`${w.origin}/#/devices/open/connection`);
  await computer.locator('.row [role="status"]', { hasText: 'Connected' }).waitFor();
  await look(computer, 'usb-computer');
  await computer.evaluate(() => window.__plug(false));
  await computer.getByText('No cable').waitFor();
  await look(computer, 'usb-out');
  expect(found).toEqual([]);
});

it('changes with one tap in the account, and stays', async () => {
  w.seed();
  const page = await open();
  await linked(page);
  await page.getByRole('button', { name: 'Tu cuenta' }).tap();
  await shot(page, 'account-language-phone');
  await page.getByRole('button', { name: 'English' }).tap();
  // It loads again, and they are where they were.
  await page.getByRole('heading', { name: 'Your account', level: 1 }).waitFor();
  await page.reload();
  await page.getByRole('heading', { name: 'Your account', level: 1 }).waitFor();
  await page.getByRole('button', { name: 'Español' }).tap();
  await page.getByRole('heading', { name: 'Tu cuenta', level: 1 }).waitFor();
});

it('fits the narrowest screen in English', async () => {
  w.seed();
  const page = await open({ ...ENGLISH, viewport: { width: 320, height: 568 }, deviceScaleFactor: 2, hasTouch: true, isMobile: true });
  await connected(page);
  for (const name of ['Control', 'Access', 'Devices']) {
    await page.getByRole('button', { name, exact: true }).tap();
    await shot(page, `en-320-${name}`);
    await fits(page, name);
  }
});
