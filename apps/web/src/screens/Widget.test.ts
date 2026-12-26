import { describe, expect, it } from 'vitest';
import { returnIntent, widgetRequest } from './Widget';

const key = { id: 'k', deviceId: 'd', userId: 'ada', name: 'Widget', createdAt: '2026-01-01T00:00:00.000Z', secret: 'ck_secret' };
const request = { widget: '7', state: 'nonce-of-the-widget' };

describe('the Android widget page', () => {
  it('opens only for a widget and its nonce', () => {
    expect(widgetRequest('?widget=7&state=nonce-of-the-widget')).toEqual(request);
    expect(widgetRequest('?widget=7')).toBe(null);
    expect(widgetRequest('?widget=x&state=nonce-of-the-widget')).toBe(null);
    expect(widgetRequest('')).toBe(null);
  });
  it('hands the key back with the shot, whatever the device is called', () => {
    const shot = { mode: 'shock', intensity: 30, durationMs: 1000 } as const;
    expect(returnIntent(request, 'https://a.example', { id: 'd', name: 'Mi;end 100 %' }, { ...key, shot })).toBe(
      'intent://widget#Intent;scheme=concurrent;package=app.concurrent.android;S.widget=7;S.state=nonce-of-the-widget;' +
        'S.server=https%3A%2F%2Fa.example;S.device=d;S.name=Mi%3Bend%20100%20%25;S.key=ck_secret;S.mode=shock;i.intensity=30;i.durationMs=1000;end',
    );
  });
  it('says nothing about a shot when the widget only stops', () => {
    expect(returnIntent(request, 'https://a.example', { id: 'd', name: 'Collar' }, { ...key, shot: null })).toMatch(/;S\.key=ck_secret;end$/);
  });
});
