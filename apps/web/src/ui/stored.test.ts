import { afterEach, describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import { inApp, noteApp, offlineLink } from '../control/notice';
import { takingOf } from '../control/told';
import { installed } from '../control/update';
import { storedJson, storedText } from './stored';

/** A browser that keeps things, with these in it. */
function keeps(kept: Record<string, string> = {}, place = 'localStorage') {
  vi.stubGlobal(place, { getItem: (key: string) => kept[key] ?? null, setItem: (key: string, value: string) => void (kept[key] = value), removeItem: (key: string) => delete kept[key] });
  return kept;
}
/** One that does not even let a page ask. */
function refuses() {
  for (const place of ['localStorage', 'sessionStorage'])
    vi.stubGlobal(place, new Proxy({}, { get: () => { throw new DOMException('The operation is insecure.', 'SecurityError'); } }));
}
afterEach(() => vi.unstubAllGlobals());

const Names = z.object({ names: z.array(z.string()) });
const names = () => storedJson('names', Names, { names: [] });

describe('what the browser keeps', () => {
  it('is read as it was written, and can be taken away', () => {
    const kept = keeps();
    expect(storedText('word').write('one')).toBe(true);
    expect(names().write({ names: ['Ada'] })).toBe(true);
    expect(kept).toEqual({ word: 'one', names: '{"names":["Ada"]}' });
    expect([storedText('word').read(), names().read()]).toEqual(['one', { names: ['Ada'] }]);
    expect([storedText('word').write(null), names().write(null)]).toEqual([true, true]);
    expect(kept).toEqual({});
    expect([storedText('word').read(), names().read()]).toEqual([null, { names: [] }]);
  });
  it('is nothing when it is not what it should be', () => {
    for (const rubbish of ['', 'null', '{', '[]', '{"names":[1]}']) {
      keeps({ names: rubbish });
      expect(names().read(), rubbish).toEqual({ names: [] });
    }
  });
  it('is of this tab alone when it is asked so', () => {
    const [here, always] = [keeps({}, 'sessionStorage'), keeps()];
    storedText('word', 'sessionStorage').write('one');
    expect([here, always]).toEqual([{ word: 'one' }, {}]);
  });
});

it('a browser that keeps nothing does not stop the page', () => {
  refuses();
  vi.stubGlobal('location', { href: 'https://here.test/?android=0&app=nightly&version=1&revision=3&language=en&offline=1' });
  vi.stubGlobal('history', { replaceState: () => {} });
  expect([storedText('word').read(), storedText('word').write('one'), names().read(), names().write({ names: [] })]).toEqual([null, false, { names: [] }, false]);
  expect(noteApp).not.toThrow();
  expect([inApp(), offlineLink(), takingOf('ada'), installed()]).toEqual([false, null, null, null]);
});
