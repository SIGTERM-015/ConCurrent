import { expect, it } from 'vitest';
import { PHONE, w, open, linked, until, last, centre, holding } from './harness.mjs';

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
    const page = await open(PHONE, { path: '/#/widgets' });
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
      const button = await centre(page.locator('.hold'));
      await touch.down(2, button);
      await until(() => last() === 'hold');
      await touch.up(2);
      await until(() => last() === 'release');
    }
  });
