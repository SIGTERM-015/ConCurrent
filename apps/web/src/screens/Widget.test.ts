import { describe, expect, it } from 'vitest';
import { widgetRequest } from '../control/asked';
import { returnIntent } from './Widget';

const key = { id: 'k', deviceId: 'd', userId: 'ada', name: 'Widget', widget: true, notice: false, cable: false, createdAt: '2026-01-01T00:00:00.000Z', secret: 'ck_secret' };
const request = { widget: '7', state: 'nonce-of-the-widget', nightly: false };

describe('the Android widget page', () => {
  it('opens only for a widget and its nonce', () => {
    expect(widgetRequest('?widget=7&state=nonce-of-the-widget')).toEqual(request);
    expect(widgetRequest('?widget=7&state=nonce-of-the-widget&app=nightly')).toEqual({ ...request, nightly: true });
    expect(widgetRequest('?widget=7')).toBe(null);
    expect(widgetRequest('?widget=x&state=nonce-of-the-widget')).toBe(null);
    expect(widgetRequest('')).toBe(null);
  });
  it('hands the key back with the shot, whatever the device is called', () => {
    const shot = { mode: 'shock' as const, intensity: 80, durationMs: 1000, otherModes: ['vibrate' as const] };
    expect(returnIntent(request, 'https://a.example', { id: 'd', name: 'Mi;end 100 %' }, { ...key, shot }, 30)).toBe(
      'intent://widget#Intent;scheme=concurrent;package=app.concurrent.android;S.widget=7;S.state=nonce-of-the-widget;' +
        'S.server=https%3A%2F%2Fa.example;S.device=d;S.name=Mi%3Bend%20100%20%25;S.key=ck_secret;S.language=es;S.vision=normal;S.mode=shock;S.modes=shock%2Cvibrate;i.intensity=30;i.max=80;i.durationMs=1000;end',
    );
  });
  it('goes back to the nightly app when that one asked', () => {
    expect(returnIntent({ ...request, nightly: true }, 'https://a.example', { id: 'd', name: 'Collar' }, { ...key, shot: null }, 30)).toMatch(/;package=app\.concurrent\.android\.nightly;/);
  });
  it('says nothing about a shot when there is none', () => {
    expect(returnIntent(request, 'https://a.example', { id: 'd', name: 'Collar' }, { ...key, shot: null }, 30)).toMatch(/;S\.key=ck_secret;S\.language=es;S\.vision=normal;end$/);
  });
});
