import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { apart, contrast, EYES, hex, hueApart, PARTIAL, palette, rgb, seenBy, type Paper } from './sight';
import { VISIONS } from './theme';

const css = readFileSync(new URL('../styles.css', import.meta.url), 'utf8');
const PAPERS: Paper[] = ['light', 'dark'];

describe('what each kind of eyes sees', () => {
  // What the C library of DaltonLens gives for the same four colours.
  it.each([
    ['protan', ['#615524', '#887839', '#1a2437', '#0064d0']],
    ['deutan', ['#79681a', '#7c6e3c', '#282c36', '#0069cf']],
    ['tritan', ['#a93d4f', '#5a7681', '#3f2125', '#00748f']],
  ] as const)('%s', (eyes, seen) => {
    const channels = (c: string) => rgb(c).map((v) => Math.round(v * 255));
    ['#a84423', '#4c7f3a', '#421d37', '#3060d0'].forEach((colour, i) => {
      const [got, want] = [channels(hex(seenBy(eyes, rgb(colour)))), channels(seen[i]!)];
      got.forEach((v, j) => expect(Math.abs(v - want[j]!)).toBeLessThanOrEqual(1));
    });
  });
  it('only light without colours, which for the rods alone is hardly red, and no change with all of them', () => {
    expect([hex(seenBy('mono', rgb('#ff0000'))), hex(seenBy('rod', rgb('#ff0000'))), hex(seenBy('normal', rgb('#a84423')))]).toEqual(['#7f7f7f', '#333333', '#a84423']);
  });
  it('leaves a grey as it is for everybody', () => {
    for (const eyes of EYES) expect(apart(eyes, seenBy(eyes, rgb('#808080')), rgb('#808080')), eyes).toBeLessThan(0.7);
  });
});

it('measures as WCAG and CIEDE2000 say', () => {
  expect(contrast(rgb('#ffffff'), rgb('#000000'))).toBeCloseTo(21, 5);
  expect(contrast(rgb('#767676'), rgb('#ffffff'))).toBeCloseTo(4.54, 2);
  expect(apart('normal', rgb('#000000'), rgb('#ffffff'))).toBeCloseTo(100, 1);
  expect(apart('normal', rgb('#ff0000'), rgb('#00ff00'))).toBeCloseTo(86.6, 1);
  expect(apart('normal', rgb('#0000ff'), rgb('#ff0000'))).toBeCloseTo(52.9, 1);
});

it('reads the colours of a look as a browser would', () => {
  const sheet = `:root, [data-theme='light'] { --ink: #111111; --paper: #eeeeee; --mix: color-mix(in srgb, red, blue); }
    /* [data-theme='light'] { --ink: #999999; } */
    [data-theme='dark'] { --ink: #222222; }
    [data-theme='dark'][data-vision='cvd'] { --ink: #333333; }
    [data-vision='cvd'] { --ink: #444444; --paper: #555555; }
    [data-theme='dark'] .sky { --ink: #666666; }`;
  const ink = (theme: Paper, vision: 'normal' | 'cvd') => hex(palette(sheet, theme, vision)('ink'));
  expect([ink('light', 'normal'), ink('dark', 'normal'), ink('light', 'cvd'), ink('dark', 'cvd')]).toEqual(['#111111', '#222222', '#444444', '#333333']);
  expect(hex(palette(sheet, 'dark', 'cvd')('paper'))).toBe('#555555');
  expect(() => palette(sheet, 'light', 'normal')('mix')).toThrow('--mix');
});

const LOOKS = PAPERS.flatMap((theme) => VISIONS.map((vision) => [theme, vision] as const));
describe.each(LOOKS)('%s, %s', (theme, vision) => {
  const of = palette(css, theme, vision);

  it('can be read on its paper', () => {
    for (const paper of ['paper', 'plate']) {
      for (const text of ['ink', 'muted', 'bad', 'live', 'hot', 'hot-deep']) expect(contrast(of(text), of(paper)), `${text} on ${paper}`).toBeGreaterThanOrEqual(4.5);
      for (const part of ['print', 'print-hot', 'good']) expect(contrast(of(part), of(paper)), `${part} on ${paper}`).toBeGreaterThanOrEqual(3);
    }
    expect(contrast(of('on-bad'), of('bad-ground')), 'on-bad').toBeGreaterThanOrEqual(4.5);
  });

  it('nobody with colours takes trouble for Shock', () => {
    for (const bad of ['bad', 'bad-ground']) for (const hot of ['hot', 'print-hot']) expect(apart('normal', of(bad), of(hot)), `${bad}, ${hot}`).toBeGreaterThanOrEqual(20);
  });
});

describe.each(PAPERS)('the inks of Control, %s', (theme) => {
  it('stay far apart for who confuses some colours', () => {
    const of = palette(css, theme, 'cvd');
    for (const eyes of PARTIAL) {
      expect(apart(eyes, of('print'), of('print-hot')), `print, ${eyes}`).toBeGreaterThanOrEqual(40);
      expect(hueApart(eyes, of('print'), of('print-hot')), `hue, ${eyes}`).toBeGreaterThanOrEqual(60);
      expect(apart(eyes, of('live'), of('hot')), `dial, ${eyes}`).toBeGreaterThanOrEqual(40);
      expect(apart(eyes, of('live'), of('hot-deep')), `number, ${eyes}`).toBeGreaterThanOrEqual(35);
    }
  });

  it('are light against dark for who sees none, also with the rods alone', () => {
    const of = palette(css, theme, 'achroma');
    for (const eyes of ['mono', 'rod'] as const)
      for (const [live, hot] of [['print', 'print-hot'], ['live', 'hot'], ['live', 'hot-deep']] as const)
        expect(contrast(seenBy(eyes, of(live)), seenBy(eyes, of(hot))), `${live}, ${eyes}`).toBeGreaterThanOrEqual(3);
  });
});
