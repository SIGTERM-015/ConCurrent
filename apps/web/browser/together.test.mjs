import { randomUUID } from 'node:crypto';
import { expect, it } from 'vitest';
import { DESKTOP, PHONE, w, open, shot, linked, until, holds, holding, fingers, centre } from './harness.mjs';

const policy = { view: true, vibrate: true, sound: false, shock: false, maxIntensity: 25, maxDuration: null, cooldown: 0, games: false, webhooks: false };
/** Ada's own device, and one of Leo's with a cap of 25 and only vibration. */
function two() {
  const { device } = w.seed();
  const space = { id: randomUUID(), name: 'Leo', ownerId: 'leo' };
  const band = { id: randomUUID(), name: 'Banda', spaceId: space.id, kind: 'openshock', online: null, worn: true, warn: null, paused: false, pausedUntil: null };
  w.spaces.push(space);
  w.devices.push(band);
  w.members.push({ spaceId: space.id, userId: 'leo', name: 'Leo', grants: {} });
  w.members.find((m) => m.userId === 'ada').grants[band.id] = policy;
  w.connections.push({ id: randomUUID(), spaceId: space.id, kind: 'openshock', label: 'Leo', createdAt: new Date().toISOString(), deviceIds: [band.id] });
  return { device, band };
}
const of = (d, list = w.messages) => list.filter((m) => m.device === d.id);
async function join(page) {
  await page.getByRole('button', { name: '+ Otro a la vez' }).click();
  await page.getByRole('checkbox', { name: 'Banda' }).check();
}

it('moves two devices with one finger, each up to its own cap, and stops both', async () => {
  const { device, band } = two();
  const page = await open();
  await linked(page);
  await join(page);
  await shot(page, 'juntos-elegir-phone');
  await page.getByRole('button', { name: 'Listo' }).click();
  await page.getByRole('button', { name: 'y Banda' }).waitFor();
  await until(() => [...w.sockets].some((s) => s.device === band.id));
  await page.waitForTimeout(200);
  const { touch, at } = await holding(page);
  await touch.move(1, { x: at.x, y: at.y - 120 });
  await until(() => of(device, holds()).at(-1).level > 40 && of(band, holds()).at(-1)?.level === 25);
  await shot(page, 'juntos-en-contacto-phone');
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
  await page.getByText('Banda: Se ha cortado la conexión').waitFor();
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

it('leaves out a device that has no Electro, and says so', async () => {
  const { device, band } = two();
  const page = await open(DESKTOP);
  await linked(page);
  await join(page);
  await page.getByRole('button', { name: 'Listo' }).click();
  await page.getByRole('button', { name: 'Electro' }).click();
  await page.getByText('Banda: no puedes usar Electro.').waitFor();
  await shot(page, 'juntos-sin-electro-desktop');
  await page.locator('.touch').focus();
  await page.keyboard.down(' ');
  await until(() => of(device, holds()).length > 1);
  await page.keyboard.up(' ');
  expect(of(band, holds())).toEqual([]);
});

it('remembers who goes along, and a new choice starts alone', async () => {
  const { band } = two();
  const page = await open();
  await linked(page);
  await join(page);
  await page.reload();
  await page.getByRole('button', { name: 'y Banda' }).waitFor();
  await page.getByRole('combobox', { name: 'Aparato' }).selectOption(band.id);
  await page.getByRole('button', { name: '+ Otro a la vez' }).waitFor();
});

it('says which device did not confirm its stop', async () => {
  const { band } = two();
  const page = await open();
  await linked(page);
  await join(page);
  await page.getByRole('button', { name: 'Listo' }).click();
  await until(() => [...w.sockets].some((s) => s.device === band.id));
  for (const s of w.sockets)
    if (s.device === band.id) s.ws.send(JSON.stringify({ type: 'state', simulated: false, mode: null, requestedLevel: 0, acknowledgedLevel: 0, lastAckAt: null, stopUnconfirmed: true, busy: false, warning: false }));
  await page.getByText('Banda no ha confirmado la parada.').waitFor();
  await page.getByRole('button', { name: 'Parar otra vez' }).tap();
  await until(() => w.hits('POST', new RegExp(`devices/${band.id}/stop`)).length === 1);
  await page.locator('.stop-failed.done').waitFor();
});

it('says that someone else is using it, and lets only the owner take over', async () => {
  const { space, device } = w.seed();
  for (const [id, name] of [['vera', 'Vera'], ['leo', 'Leo']]) w.members.push({ spaceId: space.id, userId: id, name, grants: { [device.id]: policy } });
  const [ada, vera, leo] = [await open(), await open(PHONE, { user: 'vera' }), await open(PHONE, { user: 'leo' })];
  for (const page of [ada, vera, leo]) await linked(page);
  const { touch } = await holding(vera);
  for (const page of [ada, leo]) await page.locator('.link', { hasText: 'Ocupado' }).waitFor();
  await leo.locator('.caption', { hasText: 'Lo está usando otra persona.' }).waitFor();
  expect(await vera.locator('.link').innerText()).toContain('Puesto');
  expect(await leo.locator('.touch').getAttribute('aria-disabled')).toBe('true');
  await shot(leo, 'ocupado-phone');
  // A touch of the other guest sends nothing.
  const before = w.messages.filter((m) => m.type === 'hold' && m.level !== 20).length;
  const theirs = await fingers(leo);
  await theirs.down(1, await centre(leo.locator('.touch')));
  await leo.waitForTimeout(300);
  await theirs.up(1);
  expect(w.messages.filter((m) => m.type === 'hold' && m.level !== 20)).toHaveLength(before);
  const own = await fingers(ada);
  await own.down(1, await centre(ada.locator('.touch')));
  await vera.locator('.link', { hasText: 'Ocupado' }).waitFor();
  await own.up(1);
  await touch.up(1);
  for (const page of [ada, vera, leo]) await linked(page);
});
