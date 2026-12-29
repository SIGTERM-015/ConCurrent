import { afterEach, beforeEach, expect, it, vi } from 'vitest';

let kept: Record<string, string>;
const root = { dataset: {} as Record<string, string> };
const start = async () => {
  vi.resetModules();
  const theme = await import('./theme');
  theme.startTheme();
  return theme;
};
beforeEach(() => {
  kept = {};
  root.dataset = {};
  vi.stubGlobal('localStorage', { getItem: (key: string) => kept[key] ?? null, setItem: (key: string, value: string) => void (kept[key] = value) });
  vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener() {} }));
  vi.stubGlobal('document', { documentElement: root, querySelector: () => null });
  vi.stubGlobal('getComputedStyle', () => ({ getPropertyValue: () => '' }));
});
afterEach(() => vi.unstubAllGlobals());

it('keeps the colour vision apart from the theme, and tells who paints by hand', async () => {
  const theme = await start();
  expect([theme.vision(), root.dataset]).toEqual(['normal', { theme: 'light', vision: 'normal' }]);
  const heard = vi.fn();
  theme.onTheme(heard);
  theme.setVision('cvd');
  theme.setTheme('dark');
  expect(heard).toHaveBeenCalledTimes(2);
  const again = await start();
  expect([again.theme(), again.vision(), root.dataset]).toEqual(['dark', 'cvd', { theme: 'dark', vision: 'cvd' }]);
});

it('takes what it does not know as normal, and works in a browser that keeps nothing', async () => {
  kept['concurrent-vision'] = 'x-ray';
  expect((await start()).vision()).toBe('normal');
  const never = () => {
    throw new Error('denied');
  };
  vi.stubGlobal('localStorage', { getItem: never, setItem: never });
  const theme = await start();
  theme.setVision('achroma');
  expect([theme.vision(), root.dataset.vision]).toEqual(['achroma', 'achroma']);
});
