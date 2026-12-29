// The list of one of several values, the number inside the one of the vibration, and the hour and the day.
import { describe, expect, it } from 'vitest';
import { choose, DESKTOP, linked, open, optionsOf, PHONE, pick, shot, until, w, lent, fits } from './harness.mjs';

const SMALL = { ...PHONE, viewport: { width: 320, height: 568 } };
const GRANT = lent({ shock: true, maxIntensity: 55, maxDuration: 5 });
const list = (page) => page.locator('.unfolded');
const combo = (page, name) => page.getByRole('combobox', { name, exact: true });
/** On the permission of Vera for the device, with everything unfolded. */
async function permission(options, change = {}, more) {
  const { space, device } = w.seed();
  w.lend(space, 'vera', { [device.id]: { ...GRANT, ...change } });
  const page = await open(options, { path: `/#/access/person/vera/${device.id}`, ...more });
  await page.locator('summary').click();
  return page;
}
const save = async (page) => {
  await page.getByRole('button', { name: /^(Guardar|Save)$/ }).click();
  await until(() => w.members.at(-1).grants !== undefined && w.hits('PATCH', /members/).length + w.hits('PUT', /./).length > 0);
};
const lit = (page) => page.evaluate(() => document.getElementById(document.activeElement.getAttribute('aria-activedescendant'))?.textContent);
const inside = async (page) => {
  const { x, y, width, height } = await list(page).boundingBox();
  const view = page.viewportSize();
  expect([x >= 0, y >= 0, x + width <= view.width, y + height <= view.height]).toEqual([true, true, true, true]);
  return { x, y, width, height };
};

describe('a list', () => {
  it('is used with a finger, and a touch outside only closes it', async () => {
    const page = await permission(PHONE);
    const time = combo(page, 'Tiempo máximo seguido');
    await time.tap();
    expect(await page.getByRole('option', { name: '5 s', exact: true }).getAttribute('aria-selected')).toBe('true');
    await inside(page);
    // Right over a switch, which stays as it is.
    const other = page.getByRole('switch', { name: 'Vibración' });
    const { x, y } = await other.boundingBox();
    await page.touchscreen.tap(20, y + 10);
    await list(page).waitFor({ state: 'detached' });
    expect([await other.isChecked(), await time.innerText(), x > 0]).toEqual([true, '5 s', true]);
    await time.tap();
    await page.getByRole('option', { name: '10 s', exact: true }).tap();
    await list(page).waitFor({ state: 'detached' });
    expect(await time.innerText()).toBe('10 s');
    // From anywhere on its row.
    const name = await page.getByText('Espera entre usos').boundingBox();
    await page.touchscreen.tap(name.x + 10, name.y + name.height / 2);
    expect(await page.getByRole('listbox', { name: 'Espera entre usos' }).isVisible()).toBe(true);
  });

  it('is used with a mouse', async () => {
    const page = await permission(DESKTOP);
    await choose(combo(page, 'Tiempo máximo seguido'), 'Sin límite');
    expect(await combo(page, 'Tiempo máximo seguido').innerText()).toBe('Sin límite');
    expect(await combo(page, 'Tiempo máximo seguido').evaluate((el) => el === document.activeElement)).toBe(true);
  });

  it('is used with a keyboard: arrows, ends, letters, and back on its button', async () => {
    const page = await permission(DESKTOP);
    const time = combo(page, 'Tiempo máximo seguido');
    const press = (key) => page.keyboard.press(key);
    await time.focus();
    await press('ArrowDown');
    expect([await time.getAttribute('aria-expanded'), await lit(page)]).toEqual(['true', '5 s']);
    await press('ArrowDown');
    expect(await lit(page)).toBe('10 s');
    await press('Home');
    expect(await lit(page)).toBe('Sin límite');
    await press('ArrowUp');
    expect(await lit(page)).toBe('Sin límite');
    await press('End');
    expect(await lit(page)).toBe('30 min');
    await press('Escape');
    expect([await time.getAttribute('aria-expanded'), await time.innerText()]).toEqual(['false', '5 s']);
    await press('Enter');
    await press('ArrowDown');
    await press('Enter');
    expect(await time.innerText()).toBe('10 s');
    await press(' ');
    expect(await lit(page)).toBe('10 s');
    await press('ArrowUp');
    await press(' ');
    expect([await time.getAttribute('aria-expanded'), await time.innerText()]).toEqual(['false', '5 s']);
    // Letters open it, and what is typed together is one word.
    await page.keyboard.type('30 m');
    expect(await lit(page)).toBe('30 min');
    // It goes on to the next field with what was lit.
    await press('Tab');
    expect(await time.innerText()).toBe('30 min');
    expect(await combo(page, 'Espera entre usos').evaluate((el) => el === document.activeElement)).toBe(true);
    const day = combo(page, 'Espera entre usos');
    await page.keyboard.type('2');
    expect(await lit(page)).toBe('2 s');
    await page.keyboard.type('2');
    expect(await lit(page)).toBe('20 s');
    await press('Escape');
    expect(await day.innerText()).toBe('Sin espera');
  });

  it('Escape closes only the list, not the sheet that it is in', async () => {
    w.seed();
    const page = await open(DESKTOP);
    await linked(page);
    await page.getByRole('button', { name: 'Tu cuenta' }).click();
    const row = page.getByRole('button', { name: /^Vibrar antes de Electro/ });
    await row.click();
    // Over the sheet, not behind it.
    const { x, y, width } = await inside(page);
    expect(await page.evaluate(([x, y]) => !!document.elementFromPoint(x, y).closest('.unfolded'), [x + width / 2, y + 20])).toBe(true);
    await page.keyboard.press('Escape');
    await list(page).waitFor({ state: 'detached' });
    expect(await page.getByRole('dialog', { name: 'Tu cuenta' }).isVisible()).toBe(true);
    expect(await row.evaluate((el) => el === document.activeElement)).toBe(true);
    await page.keyboard.press('Escape');
    await page.getByRole('dialog').waitFor({ state: 'detached' });
  });

  for (const [size, options] of [['320', SMALL], ['a short window', { viewport: { width: 700, height: 320 } }]])
    it(`never leaves the screen, and moves inside (${size})`, async () => {
      const page = await permission(options, { schedule: [{ day: 5, start: '20:00', end: '22:00' }] });
      for (const name of ['Tiempo máximo seguido', 'Día del horario 1', 'Inicio del horario 1, hora', 'Fin del horario 1, minutos']) {
        const button = combo(page, name);
        await button.scrollIntoViewIfNeeded();
        await button.click();
        const box = await inside(page);
        const own = await button.boundingBox();
        // It does not cover what opened it.
        expect(box.y >= own.y + own.height || box.y + box.height <= own.y, name).toBe(true);
        // The one that is chosen is in sight.
        const chosen = await page.locator('.option[aria-selected="true"]').boundingBox();
        expect(chosen.y >= box.y - 1 && chosen.y + chosen.height <= box.y + box.height + 1, name).toBe(true);
        await page.keyboard.press('Escape');
      }
      await fits(page);
      await combo(page, 'Tiempo máximo seguido').click();
      await page.keyboard.press('End');
      await page.getByRole('option', { name: '30 min', exact: true }).click();
      expect(await combo(page, 'Tiempo máximo seguido').innerText()).toBe('30 min');
    });

  it('goes over its row near the bottom of the screen', async () => {
    const page = await permission(PHONE, { schedule: [{ day: 5, start: '20:00', end: '22:00' }] });
    const day = combo(page, 'Día del horario 1');
    await day.evaluate((el) => el.scrollIntoView({ block: 'end' }));
    await page.evaluate(() => scrollTo(0, document.body.scrollHeight));
    await day.tap();
    const box = await inside(page);
    expect(box.y + box.height).toBeLessThanOrEqual((await day.boundingBox()).y);
    expect(await page.getByRole('option').allInnerTexts()).toEqual(['Dom', 'Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb']);
  });

  it('a form is not sent until one is chosen, and then its list is there', async () => {
    w.seed({ shocker: null });
    w.connections[0].deviceIds = [];
    w.devices.push({ ...w.devices[0], id: 'another', name: 'Otra' });
    const page = await open(DESKTOP, { path: '/?cable=nonce-of-the-cable&hub=Next&shockers=420,421&phone=Pixel' });
    await choose(combo(page, 'Shocker 420'), 'Collar');
    await page.getByRole('button', { name: 'Activar USB' }).click();
    await page.getByRole('listbox', { name: 'Shocker 421' }).waitFor();
    expect(w.hits('POST', /\/keys$/)).toEqual([]);
    await page.getByRole('option', { name: 'Ninguno' }).click();
    await page.getByRole('button', { name: 'Activar USB' }).click();
    await until(() => w.hits('POST', /\/keys$/).length === 1);
  });
});

describe('the vibration before a shock', () => {
  const row = (page) => page.getByRole('button', { name: /^Vibrar antes/ });
  const field = (page) => list(page).getByRole('textbox');
  const saved = (page) => page.evaluate(() => Object.values({ ...localStorage }).map((v) => /"warn":(\d+|null)/.exec(v)?.[1]).filter((v) => v !== undefined));
  async function control(options = PHONE, grant) {
    const { space, device } = w.seed();
    if (grant) w.lend(space, 'vera', { [device.id]: { ...GRANT, ...grant } });
    const page = await open(options, grant ? { user: 'vera' } : {});
    await linked(page);
    await pick(page, 'Electro');
    return page;
  }

  for (const [size, options] of [['phone', PHONE], ['320', SMALL]])
    it(`has the number inside its option (${size})`, async () => {
      const page = await control(options);
      expect(await optionsOf(row(page))).toEqual(['No', 'Cada descarga', 'La primera cada']);
      await row(page).tap();
      await inside(page);
      // The option takes the number that is there.
      expect(await field(page).inputValue()).toBe('10');
      await list(page).getByRole('radio', { name: 'La primera cada 10 min' }).tap();
      await list(page).waitFor({ state: 'detached' });
      expect(await row(page).innerText()).toBe('Cada 10 min');
      // Writing one chooses it, and it is kept on closing, not before.
      await choose(row(page), 'No');
      await row(page).tap();
      await field(page).fill('45');
      expect(await list(page).getByRole('radio', { checked: true }).getAttribute('aria-label')).toBe('La primera cada 45 min');
      expect(await saved(page)).toEqual(['null']);
      await shot(page, `list-number-${size}`);
      await page.touchscreen.tap(10, 10);
      await list(page).waitFor({ state: 'detached' });
      expect([await row(page).innerText(), await saved(page)]).toEqual(['Cada 45 min', ['2700']]);
    });

  it('is written with a keyboard: Enter keeps it and Escape gives it up', async () => {
    const page = await control(DESKTOP);
    await row(page).focus();
    await page.keyboard.press('Enter');
    await page.keyboard.press('ArrowDown');
    await page.keyboard.press('ArrowDown');
    await page.keyboard.press('Tab');
    expect(await field(page).evaluate((el) => el === document.activeElement)).toBe(true);
    await page.keyboard.press('Control+A');
    await page.keyboard.type('20');
    await page.keyboard.press('Enter');
    await list(page).waitFor({ state: 'detached' });
    expect(await row(page).innerText()).toBe('Cada 20 min');
    expect(await row(page).evaluate((el) => el === document.activeElement)).toBe(true);
    await page.keyboard.press('Enter');
    await page.keyboard.press('Tab');
    await page.keyboard.press('Control+A');
    await page.keyboard.type('7');
    await page.keyboard.press('Escape');
    await list(page).waitFor({ state: 'detached' });
    expect(await row(page).innerText()).toBe('Cada 20 min');
  });

  it('goes from one minute to a day', async () => {
    const page = await control();
    const write = async (unit, n) => {
      await row(page).tap();
      await list(page).getByRole('button', { name: unit }).tap();
      await field(page).fill(n);
      await field(page).press('Enter');
      await list(page).waitFor({ state: 'detached' });
      return row(page).innerText();
    };
    expect(await write('Horas', '99')).toBe('Cada 24 h');
    expect(await write('Minutos', '0')).toBe('Cada minuto');
    expect(await write('Horas', '1')).toBe('Cada hora');
    expect(await write('Minutos', '90')).toBe('Cada 90 min');
    // What is no number leaves the last one that was.
    expect(await write('Minutos', '1.5')).toBe('Cada 90 min');
    expect(await write('Minutos', '')).toBe('Cada 90 min');
  });

  it('something stored in seconds is said so, and opening the list leaves it alone', async () => {
    const page = await permission(PHONE, { warn: 90 });
    expect(await row(page).innerText()).toBe('Cada 90 s');
    await row(page).tap();
    expect([await field(page).inputValue(), await list(page).getByRole('button', { pressed: true }).innerText()]).toEqual(['90', 's']);
    await page.touchscreen.tap(10, 10);
    await list(page).waitFor({ state: 'detached' });
    expect(await row(page).innerText()).toBe('Cada 90 s');
    expect(await page.getByRole('button', { name: 'Guardar' }).count()).toBe(0);
    await choose(row(page), 'Cada 5 min');
    expect(await row(page).innerText()).toBe('Cada 5 min');
  });

  it('only what is more often than what the owner asks for can be chosen', async () => {
    const page = await control(PHONE, { warn: 600 });
    expect(await row(page).innerText()).toBe('Cada 10 min');
    await row(page).tap();
    expect(await list(page).getByRole('button').count()).toBe(0);
    await field(page).fill('30');
    await field(page).press('Enter');
    await list(page).waitFor({ state: 'detached' });
    expect(await row(page).innerText()).toBe('Cada 9 min');
  });
});

describe('the day and the hour', () => {
  const NOW = `{ const Real = Date, from = Real.now(), at = Real.parse('2026-12-29T10:00:00Z'); globalThis.Date = class extends Real { constructor(...a) { a.length ? super(...a) : super(Real.now() - from + at); } static now() { return Real.now() - from + at; } }; }`;
  const grid = (page) => page.getByRole('grid');

  it('a permission ends on a day that is chosen, at its end until they say an hour', async () => {
    const page = await permission(PHONE, {}, { init: NOW });
    const day = page.getByRole('button', { name: /^Caduca/ });
    expect(await day.innerText()).toBe('Nunca');
    await day.tap();
    await inside(page);
    expect(await grid(page).locator('th').allInnerTexts()).toEqual(['L', 'M', 'X', 'J', 'V', 'S', 'D']);
    expect(await grid(page).getByRole('button', { name: 'lunes, 28 de diciembre de 2026' }).isDisabled()).toBe(true);
    await page.getByRole('button', { name: 'Mes siguiente' }).tap();
    await page.getByText('enero de 2027', { exact: true }).waitFor();
    await grid(page).getByRole('button', { name: 'sábado, 9 de enero de 2027' }).tap();
    await list(page).waitFor({ state: 'detached' });
    expect([await day.innerText(), await page.getByRole('group', { name: /^Caduca/ }).getAttribute('aria-label')]).toEqual(['9 ene 2027', 'Caduca: 23:59']);
    await choose(combo(page, 'Caduca, hora'), '21');
    await choose(combo(page, 'Caduca, minutos'), '30');
    await save(page);
    expect(w.members.at(-1).grants[w.devices[0].id].expiresAt).toBe('2027-01-09T20:30:00.000Z');
  });

  it('the month is used with a keyboard, and can be left without an end', async () => {
    const page = await permission(DESKTOP, { expiresAt: '2027-01-09T20:30:00.000Z' }, { init: NOW });
    const day = page.getByRole('button', { name: /^Caduca/ });
    const on = () => page.evaluate(() => document.activeElement.getAttribute('aria-label'));
    await day.focus();
    await page.keyboard.press('Enter');
    expect(await on()).toBe('sábado, 9 de enero de 2027');
    for (const [key, to] of [['ArrowRight', 'domingo, 10 de enero de 2027'], ['ArrowUp', 'domingo, 3 de enero de 2027'], ['Home', 'lunes, 28 de diciembre de 2026'], ['PageDown', 'viernes, 29 de enero de 2027'], ['PageDown', 'domingo, 28 de febrero de 2027']]) {
      await page.keyboard.press(key);
      // Never before today, which is the 29th.
      expect(await on(), key).toBe(key === 'Home' ? 'martes, 29 de diciembre de 2026' : to);
    }
    await page.keyboard.press('Escape');
    await list(page).waitFor({ state: 'detached' });
    expect([await day.innerText(), await day.evaluate((el) => el === document.activeElement)]).toEqual(['9 ene 2027', true]);
    await choose(day, 'Nunca');
    expect([await day.innerText(), await combo(page, 'Caduca, hora').count()]).toEqual(['Nunca', 0]);
  });

  it('the hours of a schedule are chosen in the time of the person and kept in UTC', async () => {
    const page = await permission(PHONE, { schedule: [{ day: 5, start: '20:00', end: '22:07' }] }, { init: NOW });
    expect(await page.locator('.window-row').getByRole('combobox').allInnerTexts()).toEqual(['Vie', '21', '00', '23', '07']);
    await choose(combo(page, 'Día del horario 1'), 'Sáb');
    await choose(combo(page, 'Inicio del horario 1, hora'), '00');
    await choose(combo(page, 'Fin del horario 1, minutos'), '45');
    await save(page);
    expect(w.members.at(-1).grants[w.devices[0].id].schedule).toEqual([{ day: 5, start: '23:00', end: '22:45' }]);
  });

  it('says the morning and the evening, and starts the week on Sunday, where people do', async () => {
    const page = await permission({ ...PHONE, locale: 'en-US' }, { expiresAt: '2027-01-09T20:30:00.000Z', schedule: [{ day: 5, start: '20:00', end: '22:00' }] }, { init: NOW });
    expect(await page.locator('.window-row .clock').evaluateAll((all) => all.map((one) => one.getAttribute('aria-label')))).toEqual(['Start of hours 1: 9:00 PM', 'End of hours 1: 11:00 PM']);
    await combo(page, 'Start of hours 1, hour').tap();
    expect((await page.getByRole('option').allInnerTexts()).filter((_, i) => i % 6 === 0)).toEqual(['12 AM', '6 AM', '12 PM', '6 PM']);
    await page.getByRole('option', { name: '7 PM', exact: true }).tap();
    expect(await combo(page, 'Start of hours 1, hour').innerText()).toBe('7');
    await page.getByRole('button', { name: /^Expires/ }).tap();
    expect(await grid(page).locator('th').allInnerTexts()).toEqual(['S', 'M', 'T', 'W', 'T', 'F', 'S']);
    await fits(page);
  });
});
