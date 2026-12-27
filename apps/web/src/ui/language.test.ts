import { afterEach, describe, expect, it, vi } from 'vitest';

/** The page as it opens with these languages in the browser, and this choice kept from another day. */
async function page(languages: string[], saved: string | null = null) {
  vi.resetModules();
  vi.stubGlobal('navigator', { languages });
  vi.stubGlobal('localStorage', { getItem: () => saved });
  return { ...(await import('./language')), ...(await import('./format')), ...(await import('../api/errors')) };
}
afterEach(() => vi.unstubAllGlobals());

describe('the language of the app', () => {
  it('is the first one of the browser that there is, and English when there is none', async () => {
    expect((await page(['es-MX', 'en'])).language).toBe('es');
    expect((await page(['fr', 'es', 'en'])).language).toBe('es');
    expect((await page(['en-US', 'es'])).language).toBe('en');
    expect((await page(['de'])).language).toBe('en');
  });
  it('is what the person chose, above all', async () => {
    expect((await page(['es-ES'], 'en')).language).toBe('en');
    expect((await page(['es-ES'], 'klingon')).language).toBe('es');
  });
  it('writes numbers and reasons its own way', async () => {
    const en = await page(['en-GB']);
    expect([en.percent(20), en.secondsText(1500), en.theirs('Collar', 'Ada')]).toEqual(['20%', '1.5 s', "Ada's Collar"]);
    expect(en.explainReason('PiShock did not answer')).toBe('PiShock is not answering.');
    const es = await page(['es-ES']);
    expect([es.percent(20), es.secondsText(1500), es.theirs('Collar', 'Ada')]).toEqual(['20 %', '1,5 s', 'Collar de Ada']);
  });
});
