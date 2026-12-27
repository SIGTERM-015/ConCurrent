import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { test } from 'node:test';

const root = new URL('../../', import.meta.url);
const read = (path) => readFileSync(new URL(path, root), 'utf8');
/** The mark is drawn around the middle of a 36 by 36 square. */
const MIDDLE = 18;
const drawables = 'apps/android/app/src/main/res/drawable/';

test('the mark sits in the middle of every Android icon', () => {
  const icons = readdirSync(new URL(drawables, root)).filter((name) => /^ic_(launcher|fingerprint)/.test(name));
  assert.equal(icons.length, 4);
  for (const name of icons) {
    const xml = read(drawables + name);
    const value = (key) => Number(xml.match(new RegExp(`android:${key}="([\\d.]+)"`))[1]);
    for (const [axis, side] of [['X', 'viewportWidth'], ['Y', 'viewportHeight']]) {
      const at = value(`translate${axis}`) + value(`scale${axis}`) * MIDDLE;
      assert.ok(Math.abs(at - value(side) / 2) < 0.01, `${name}: ${axis} is at ${at} of ${value(side)}`);
    }
  }
});
