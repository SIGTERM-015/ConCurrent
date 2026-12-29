import { randomUUID } from 'node:crypto';
import { expect, it } from 'vitest';
import { DESKTOP, PHONE, w, open, shot, linked, until, holds, holding, fingers, centre, line, pick, stamp, lent } from './harness.mjs';

const policy = lent({ maxIntensity: 25, maxDuration: null });
/** Ada's own device, and one of Leo's with a cap of 25 and only vibration. */
function two() {
  const { device } = w.seed();
  const space = { id: randomUUID(), name: 'Leo', ownerId: 'leo' };
  const band = { id: randomUUID(), name: 'Banda', spaceId: space.id, kind: 'openshock', online: null, worn: true, warn: null, paused: false, pausedUntil: null };
  w.spaces.push(space);
  w.devices.push(band);
  w.lend(space, 'leo');
  w.lend(space, 'ada', { [band.id]: policy });
  w.connections.push({ id: randomUUID(), spaceId: space.id, kind: 'openshock', label: 'Leo', createdAt: new Date().toISOString(), deviceIds: [band.id] });
  return { device, band };
}
const of = (d, list = w.messages) => list.filter((m) => m.device === d.id);
async function join(page) {
  await page.locator('.name button').click();
  await page.getByRole('button', { name: /^A la vez/ }).click();
  await page.getByRole('checkbox', { name: 'Banda' }).check();
}
/** The one that goes along is in the name of the screen. */
const beside = (page, name) => page.locator('.name.along', { hasText: name }).waitFor();
/** What each one gets, and its limit. */
const each = (page) => page.locator('.each > div').evaluateAll((all) => all.map((one) => [...one.querySelectorAll('.number, p span, p b')].map((part) => part.textContent.replaceAll('\u00a0', ' ')).join(' ')));

it('moves two devices with one finger, each to the same share of its own cap, and stops both', async () => {
  const { device, band } = two();
  const page = await open();
  await linked(page);
  await join(page);
  await shot(page, 'together-choose-phone');
  await page.getByRole('button', { name: 'Listo' }).click();
  await beside(page, 'Banda');
  expect(await each(page)).toEqual(['20% Collar máx. 100 %', '5% Banda máx. 25 %']);
  await until(() => [...w.sockets].some((s) => s.device === band.id));
  await page.waitForTimeout(200);
  const { touch, at } = await holding(page);
  await until(() => of(band, holds()).length > 0);
  expect([of(device, holds())[0].level, of(band, holds())[0].level]).toEqual([20, 5]);
  const { height } = await page.locator('.touch').boundingBox();
  await touch.move(1, { x: at.x, y: at.y - height * 0.3 });
  await until(() => of(device, holds()).at(-1).level === 50 && of(band, holds()).at(-1).level === 12);
  expect(await each(page)).toEqual(['50% Collar máx. 100 %', '12% Banda máx. 25 %']);
  await shot(page, 'together-touched-phone');
  await touch.move(1, { x: at.x, y: at.y - height * 0.85 });
  await until(() => of(device, holds()).at(-1).level === 100 && of(band, holds()).at(-1).level === 25);
  await touch.up(1);
  await until(() => of(device).at(-1).type === 'release' && of(band).at(-1).type === 'release');
});

it('goes on with the rest when one is cut, and brings it back only with a new touch', async () => {
  const { device, band } = two();
  const page = await open();
  await linked(page);
  await join(page);
  await page.getByRole('button', { name: 'Listo' }).click();
  await until(() => [...w.sockets].some((s) => s.device === band.id));
  await page.waitForTimeout(200);
  const { touch } = await holding(page);
  await until(() => of(band, holds()).length > 0);
  for (const s of w.sockets) if (s.device === band.id) s.ws.terminate();
  await line(page, 'Banda: Se ha cortado la conexión');
  const [mine, theirs] = [of(device, holds()).length, of(band, holds()).length];
  await until(() => of(device, holds()).length > mine + 1);
  expect(of(band, holds())).toHaveLength(theirs);
  await touch.up(1);
  await until(() => [...w.sockets].some((s) => s.device === band.id));
  await page.waitForTimeout(200);
  await touch.down(1, await page.locator('.touch').boundingBox().then((b) => ({ x: b.x + b.width / 2, y: b.y + b.height / 2 })));
  await until(() => of(band, holds()).length > theirs);
  await touch.up(1);
});

it('leaves out a device that has no Shock, and says so', async () => {
  const { device, band } = two();
  const page = await open(DESKTOP);
  await linked(page);
  await join(page);
  await page.getByRole('button', { name: 'Listo' }).click();
  await pick(page, 'Electro');
  await line(page, 'Banda: no puedes usar Electro.');
  await shot(page, 'together-without-shock-desktop');
  await page.locator('.touch').focus();
  await page.keyboard.down(' ');
  await until(() => of(device, holds()).length > 1);
  await page.keyboard.up(' ');
  expect(of(band, holds())).toEqual([]);
});

it('remembers who goes along, and a new choice starts alone', async () => {
  two();
  const page = await open();
  await linked(page);
  await join(page);
  await page.reload();
  await beside(page, 'Banda');
  await page.locator('.name button').click();
  await page.getByRole('button', { name: 'Banda De Leo' }).click();
  await page.getByRole('heading', { name: 'Banda' }).waitFor();
  expect(await page.locator('.beside').innerText()).toBe('De Leo');
});

it('says which device did not confirm its stop', async () => {
  const { band } = two();
  const page = await open();
  await linked(page);
  await join(page);
  await page.getByRole('button', { name: 'Listo' }).click();
  await until(() => [...w.sockets].some((s) => s.device === band.id));
  for (const s of w.sockets)
    if (s.device === band.id) s.ws.send(JSON.stringify({ type: 'state', simulated: false, mode: null, requestedLevel: 0, acknowledgedLevel: 0, lastAckAt: null, stopUnconfirmed: true, busy: false, warning: false, way: null }));
  await page.getByText('Banda no ha confirmado la parada.').waitFor();
  await page.getByRole('button', { name: 'Parar otra vez' }).tap();
  await until(() => w.hits('POST', new RegExp(`devices/${band.id}/stop`)).length === 1);
  await page.locator('.stop-failed.done').waitFor();
});

it('says that someone else is using it, and lets only the owner take over', async () => {
  const { space, device } = w.seed();
  for (const id of ['vera', 'leo']) w.lend(space, id, { [device.id]: policy });
  const [ada, vera, leo] = [await open(), await open(PHONE, { user: 'vera' }), await open(PHONE, { user: 'leo' })];
  for (const page of [ada, vera, leo]) await linked(page);
  const { touch } = await holding(vera);
  await ada.locator('.link', { hasText: 'En uso' }).waitFor();
  await line(ada, 'Toca para tomar el control');
  await stamp(leo, 'Ocupado');
  expect(await vera.locator('.link').innerText()).toContain('Enviando');
  expect(await leo.locator('.touch').getAttribute('aria-disabled')).toBe('true');
  await shot(leo, 'busy-phone');
  // A touch of the other guest sends nothing.
  const before = w.messages.filter((m) => m.type === 'hold' && m.level !== 20).length;
  const theirs = await fingers(leo);
  await theirs.down(1, await centre(leo.locator('.touch')));
  await leo.waitForTimeout(300);
  await theirs.up(1);
  expect(w.messages.filter((m) => m.type === 'hold' && m.level !== 20)).toHaveLength(before);
  const own = await fingers(ada);
  await own.down(1, await centre(ada.locator('.touch')));
  await stamp(vera, 'Ocupado');
  await own.up(1);
  await touch.up(1);
  for (const page of [ada, vera, leo]) await linked(page);
});

it('begins low on every one when the one that leads has the low cap, and shows shares', async () => {
  const { device, band } = two();
  const page = await open();
  await linked(page);
  await page.locator('.name button').click();
  await page.getByRole('button', { name: 'Banda De Leo' }).click();
  await page.getByRole('heading', { name: 'Banda' }).waitFor();
  await page.locator('.name button').click();
  await page.getByRole('button', { name: /^A la vez/ }).click();
  await page.getByRole('checkbox', { name: 'Collar' }).check();
  await page.getByRole('button', { name: 'Listo' }).click();
  await beside(page, 'Collar');
  expect([await page.locator('.beside').innerText(), await each(page)]).toEqual(['De Leo', ['5% Banda máx. 25 %', '20% Collar máx. 100 %']]);
  await shot(page, 'together-lower-leads-phone');
  await until(() => [...w.sockets].some((s) => s.device === device.id) && [...w.sockets].some((s) => s.device === band.id));
  await page.waitForTimeout(200);
  const { touch } = await holding(page);
  await until(() => of(device, holds()).length > 0 && of(band, holds()).length > 0);
  await touch.up(1);
  expect([of(band, holds())[0].level, of(device, holds())[0].level]).toEqual([5, 20]);
  // The two ends of a range are shares too.
  await page.getByRole('button', { name: 'Ritmo', exact: true }).tap();
  expect(await each(page)).toEqual(['2–6% Banda máx. 25 %', '8–24% Collar máx. 100 %']);
});

it('shows no shares when every device goes up to 100', async () => {
  const { device } = w.seed();
  w.devices.push({ ...device, id: 'cuff', name: 'Banda' });
  w.connections[0].deviceIds.push('cuff');
  const page = await open();
  await linked(page);
  await join(page);
  await page.getByRole('button', { name: 'Listo' }).click();
  await beside(page, 'Banda');
  expect(await page.locator('.each').count()).toBe(0);
  await until(() => [...w.sockets].some((s) => s.device === 'cuff'));
  await page.waitForTimeout(200);
  const { touch } = await holding(page);
  await until(() => holds().some((m) => m.device === 'cuff'));
  await touch.up(1);
  expect(new Set(holds().map((m) => m.level))).toEqual(new Set([20]));
});

it('goes one step in and back inside the same sheet, by keyboard too', async () => {
  two();
  const page = await open(DESKTOP);
  await linked(page);
  await page.locator('.name button').focus();
  await page.keyboard.press('Enter');
  const sheet = page.getByRole('dialog', { name: 'Aparatos' });
  await sheet.waitFor();
  await page.waitForTimeout(150);
  await shot(page, 'sheet-desktop');
  expect(await sheet.getByRole('button', { name: 'Collar', exact: true }).getAttribute('aria-pressed')).toBe('true');
  await sheet.getByRole('button', { name: 'A la vez Ninguno' }).press('Enter');
  await page.getByRole('dialog', { name: 'A la vez' }).waitFor();
  expect(await page.locator('dialog').count()).toBe(1);
  const back = page.locator('dialog .back');
  expect(await back.evaluate((el) => el === document.activeElement)).toBe(true);
  await page.getByRole('checkbox', { name: 'Banda' }).check();
  await back.press('Enter');
  const row = sheet.getByRole('button', { name: 'A la vez Banda' });
  await row.waitFor();
  expect(await row.evaluate((el) => el === document.activeElement)).toBe(true);
  await page.keyboard.press('Escape');
  await page.locator('dialog').waitFor({ state: 'detached' });
  await beside(page, 'Banda');
});

it('on a short phone says why one is left out without moving the print, also in the middle of a hold', async () => {
  const { device, band } = two();
  const page = await open({ ...PHONE, viewport: { width: 320, height: 568 } });
  await linked(page);
  await join(page);
  await page.getByRole('button', { name: 'Listo' }).click();
  await until(() => [...w.sockets].some((s) => s.device === band.id));
  await page.waitForTimeout(200);
  const print = () => page.locator('.touch').boundingBox();
  const before = await print();
  const { touch } = await holding(page);
  await until(() => of(band, holds()).length > 0);
  const during = await print();
  for (const s of w.sockets) if (s.device === band.id) s.ws.terminate();
  await line(page, 'Banda: Se ha cortado la conexión');
  expect([during, await print()]).toEqual([before, before]);
  await shot(page, 'together-cut-320');
  const count = of(device, holds()).length;
  await until(() => of(device, holds()).length > count + 1);
  expect(new Set(of(device, holds()).map((m) => m.level))).toEqual(new Set([20]));
  await touch.up(1);
});

it('a limit that changes in the middle of a hold stops whoever it is about, and counts from the next touch', async () => {
  const { device, band } = two();
  const { grants } = w.members.at(-1);
  const limit = (maxIntensity) => ((grants[band.id] = { ...policy, maxIntensity }), w.push({ type: 'access' }));
  const ready = async (page) => {
    await until(() => [device, band].every((d) => [...w.sockets].some((s) => s.device === d.id)));
    await page.waitForTimeout(300);
  };
  const page = await open(PHONE, { init: `localStorage.getItem('concurrent-devices') ?? localStorage.setItem('concurrent-devices', '["${device.id}","${band.id}"]')` });
  await linked(page);
  await ready(page);
  // The one that goes along: it lets go, and the finger goes on with the one that leads.
  let { touch } = await holding(page);
  await until(() => of(band, holds()).length > 0);
  limit(10);
  await until(() => of(band).at(-1).type === 'release');
  const [mine, theirs] = [of(device, holds()).length, of(band, holds()).length];
  await until(() => of(device, holds()).length > mine + 1);
  expect(of(band, holds())).toHaveLength(theirs);
  await touch.up(1);
  await ready(page);
  w.messages.length = 0;
  ({ touch } = await holding(page));
  await until(() => of(band, holds()).length > 0);
  await touch.up(1);
  expect([of(device, holds())[0].level, of(band, holds())[0].level]).toEqual([20, 2]);
  // The one that leads: everyone lets go, and the finger has to come back.
  await page.evaluate((ids) => localStorage.setItem('concurrent-devices', JSON.stringify(ids)), [band.id, device.id]);
  await page.reload();
  await page.getByRole('heading', { name: 'Banda' }).waitFor();
  await linked(page);
  await ready(page);
  w.messages.length = 0;
  ({ touch } = await holding(page));
  await until(() => of(device, holds()).length > 0);
  expect([of(band, holds())[0].level, of(device, holds())[0].level]).toEqual([2, 20]);
  limit(40);
  await until(() => [device, band].every((d) => of(d).at(-1).type === 'release'));
  const count = holds().length;
  await page.waitForTimeout(900);
  expect(holds()).toHaveLength(count);
  await touch.up(1);
  await ready(page);
  w.messages.length = 0;
  ({ touch } = await holding(page));
  await until(() => of(device, holds()).length > 0);
  await touch.up(1);
  expect([of(band, holds())[0].level, of(device, holds())[0].level]).toEqual([8, 20]);
});

it('offers no games when one of the devices that go together does not allow them', async () => {
  const { band } = two();
  const page = await open();
  await linked(page);
  const games = page.getByRole('button', { name: 'Juegos', exact: true });
  await games.tap();
  await join(page);
  await page.getByRole('button', { name: 'Listo' }).click();
  await beside(page, 'Banda');
  // What was chosen alone does not go on with the other one.
  await until(async () => (await games.count()) === 0);
  expect(await page.getByRole('button', { name: 'Deslizar', exact: true }).getAttribute('aria-pressed')).toBe('true');
  w.members.at(-1).grants[band.id] = { ...policy, games: true };
  w.push({ type: 'access' });
  await games.waitFor();
});
