import { expect, it } from 'vitest';
import { DESKTOP, PHONE, holding, holds, linked, open, shot, until, w } from './harness.mjs';

const VERA = { view: true, vibrate: true, sound: true, shock: false, maxIntensity: 40, maxDuration: 5, cooldown: 0, games: true, webhooks: false };
const withVera = () => {
  const seeded = w.seed();
  w.members.push({ spaceId: seeded.space.id, userId: 'vera', name: 'Vera', grants: { [seeded.device.id]: VERA } });
  return seeded;
};
const light = (page, text) => page.locator('.link', { hasText: text }).waitFor();
const tap = (page, name) => page.getByRole('button', { name }).click();
const patches = () => w.hits('PATCH', /^\/api\/v1\/devices\//).map((r) => r.body);
const fits = async (page) => expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);

for (const [size, options] of [['phone', PHONE], ['desktop', DESKTOP], ['dark', { ...PHONE, colorScheme: 'dark' }], ['320', { ...PHONE, viewport: { width: 320, height: 568 } }]])
  it(`is taken off and put on again, for everyone (${size})`, async () => {
    withVera();
    const [ada, vera] = [await open(options), await open(options, { user: 'vera' })];
    await Promise.all([linked(ada), linked(vera)]);
    await ada.locator('button.link').click();
    await ada.waitForTimeout(150);
    await shot(ada, `puesto-hoja-${size}`);
    await tap(ada, /^Me lo quito/);
    await Promise.all([light(ada, 'Quitado'), light(vera, 'Quitado')]);
    await ada.getByText('No lo llevas puesto').waitFor();
    await vera.getByText('Ada no lo lleva puesto').waitFor();
    for (const page of [ada, vera]) {
      expect(await page.locator('.modes, .touches, .stepper').count()).toBe(0);
      expect(await page.locator('.touch').getAttribute('aria-disabled')).toBe('true');
      await page.locator('.touch').click({ force: true });
      await fits(page);
    }
    expect(holds()).toEqual([]);
    expect(await vera.locator('button.link, .put-on').count()).toBe(0);
    await shot(ada, `quitado-${size}`);
    await shot(vera, `quitado-invitado-${size}`);
    await tap(ada, 'Me lo pongo');
    await Promise.all([linked(ada), linked(vera)]);
    expect(patches()).toEqual([{ worn: false }, { worn: true }]);
    expect(await vera.locator('.touches').count()).toBe(1);
  });

it('cuts what is being sent when it is taken off', async () => {
  withVera();
  const [ada, vera] = [await open(), await open(PHONE, { user: 'vera' })];
  await Promise.all([linked(ada), linked(vera)]);
  const { touch } = await holding(vera);
  await ada.locator('button.link').click();
  await tap(ada, /^Me lo quito/);
  await light(vera, 'Quitado');
  await until(() => [...w.outputs.values()].every((o) => o.requestedLevel === 0));
  await touch.up(1);
});

for (const [size, options] of [['phone', PHONE], ['320', { ...PHONE, viewport: { width: 320, height: 568 } }]])
  it(`pauses the others for ten minutes, and ten more (${size})`, async () => {
    withVera();
    const [ada, vera] = [await open(options), await open(options, { user: 'vera' })];
    await Promise.all([linked(ada), linked(vera)]);
    const before = Date.now();
    await ada.locator('button.link').click();
    await tap(ada, /^Pausar 10 min/);
    await Promise.all([light(ada, 'En pausa'), light(vera, 'En pausa')]);
    const [first] = patches();
    expect(Date.parse(first.pausedUntil) - before).toBeGreaterThanOrEqual(600_000);
    expect(Date.parse(first.pausedUntil) - before).toBeLessThan(620_000);
    await vera.getByText(/Ada lo ha pausado hasta las/).waitFor();
    await fits(ada);
    await shot(ada, `pausa-${size}`);
    await shot(vera, `pausa-invitado-${size}`);
    await tap(ada, '+10 min');
    await until(() => patches().length === 2);
    expect(Date.parse(patches()[1].pausedUntil) - Date.parse(first.pausedUntil)).toBe(600_000);
    await ada.locator('button.link').click();
    await ada.getByRole('button', { name: /^10 min más/ }).waitFor();
    await ada.waitForTimeout(150);
    await shot(ada, `pausa-hoja-${size}`);
    await ada.getByRole('button', { name: 'Cerrar' }).click();
    // The owner goes on meanwhile.
    const { touch } = await holding(ada);
    await touch.up(1);
    await ada.locator('.strip').getByRole('button', { name: 'Reanudar' }).click();
    await Promise.all([linked(ada), linked(vera)]);
  });

it('goes on by itself when the pause is over', async () => {
  const { device } = withVera();
  Object.assign(w.devices.find((d) => d.id === device.id), { paused: true, pausedUntil: new Date(Date.now() + 3500).toISOString() });
  const [ada, vera] = [await open(), await open(PHONE, { user: 'vera' })];
  await light(vera, 'En pausa');
  await Promise.all([linked(ada), linked(vera)]);
  await holding(vera);
});
