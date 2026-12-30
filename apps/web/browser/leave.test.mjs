import { expect, it } from 'vitest';
import { DESKTOP, PHONE, w, open, linked, until, last, centre, holding, holds } from './harness.mjs';

const leaving = {
  'the finger lifts': (_page, touch) => touch.up(1),
  'the page goes back': (page) => page.evaluate(() => history.back()),
  'the tab hides': (page) =>
    page.evaluate(() => {
      Object.defineProperty(document, 'hidden', { value: true, configurable: true });
      document.dispatchEvent(new Event('visibilitychange'));
    }),
  'the window loses focus': (page) => page.evaluate(() => window.dispatchEvent(new Event('blur'))),
  'the screen turns': (page) => page.setViewportSize({ width: 844, height: 390 }),
};
for (const [how, leave] of Object.entries(leaving))
  it(`stops when ${how}, and can hold again`, async () => {
    w.seed();
    const page = await open(PHONE, { path: '/#/access' });
    await page.locator('.nav button', { hasText: 'Control' }).click();
    await linked(page);
    const { touch } = await holding(page);
    await leave(page, touch);
    await until(() => last() === 'release', 'a release arrives');
    const count = w.messages.length;
    await page.waitForTimeout(900);
    expect(w.messages.length).toBe(count);
    if (how === 'the finger lifts' || how === 'the window loses focus') {
      await touch.up(1).catch(() => {});
      await touch.down(2, await centre(page.locator('.touch')));
      await until(() => last() === 'hold');
      await touch.up(2);
      await until(() => last() === 'release');
    }
  });

/** What was sent last, once another heartbeat went out. */
async function goesOn(page) {
  const count = holds().length;
  await until(() => holds().length > count + 1);
  expect(last()).toBe('hold');
}

for (const way of ['Deslizar', 'Anillos'])
  it(`another size of the window lifts no finger, and does not move the level either (${way})`, async () => {
    w.seed();
    const page = await open();
    await linked(page);
    if (way !== 'Deslizar') await page.getByRole('button', { name: way }).tap();
    const { touch, at } = await holding(page);
    await touch.move(1, { x: at.x, y: at.y - 60 });
    await until(() => holds().at(-1).level !== holds()[0].level);
    await page.waitForTimeout(500);
    const { level } = holds().at(-1);
    const count = w.messages.length;
    // The bar of the browser, a keyboard, or half of the screen for another app.
    for (const height of [780, 560, 844]) {
      await page.setViewportSize({ width: 390, height });
      // A finger that rests still trembles.
      await touch.move(1, { x: at.x + 1, y: at.y - 60 });
      await touch.move(1, { x: at.x, y: at.y - 60 });
      await goesOn(page);
    }
    expect([...new Set(w.messages.slice(count).map((m) => m.level ?? m.type))]).toEqual([level]);
    await touch.up(1);
    await until(() => last() === 'release');
  });

it('on a computer the window can change its size under a mouse that is down', async () => {
  w.seed();
  const page = await open(DESKTOP);
  await linked(page);
  const at = await centre(page.locator('.touch'));
  await page.mouse.move(at.x, at.y);
  await page.mouse.down();
  await until(() => holds().length > 0);
  await page.setViewportSize({ width: 1100, height: 800 });
  await goesOn(page);
  expect(w.messages.filter((m) => m.type === 'release')).toEqual([]);
  await page.mouse.up();
  await until(() => last() === 'release');
});
