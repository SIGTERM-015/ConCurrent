import { describe, expect, it } from 'vitest';
import { ApiError } from './client';
import { explain, explainCode, explainReason } from './errors';

describe('what went wrong, in words', () => {
  it('translates the reasons the drivers give', () => {
    expect(explainReason('PiShock authentication failed (HTTP 401)')).toBe('PiShock no reconoce el usuario o la clave.');
    expect(explainReason('OpenShock authentication failed (HTTP 401)')).toBe('OpenShock no reconoce ese token.');
    expect(explainReason('OpenShock token lacks the permission to use shockers (HTTP 403)')).toBe(
      'Al token de OpenShock le falta el permiso shockers.use.',
    );
    expect(explainReason('PiShock hub needs V3 firmware (HTTP 406)')).toBe('El hub necesita el firmware V3. Actualízalo en PiShock.');
    expect(explainReason('PiShock share must allow vibration, because stopping uses it (HTTP 405)')).toBe(
      'El código para compartir de PiShock tiene que permitir la vibración. Hace falta para parar.',
    );
    expect(explainReason('PiShock did not answer')).toBe('PiShock no responde.');
  });
  it('says what is wrong with the cable, which is not of the provider', () => {
    expect(explainCode('send_failed', 'The cable phone is not connected')).toBe('El móvil del cable no está conectado.');
    expect(explainCode('send_failed', 'The cable phone did not answer')).toBe('El móvil del cable no responde.');
    expect(explainCode('stop_failed', 'The hub did not take the order')).toBe('El aparato no ha confirmado la parada. El hub no ha recibido la orden.');
  });
  it('shows a reason it does not know as it came', () => {
    expect(explainReason('PiShock request failed (HTTP 418)')).toBe('El proveedor dice: PiShock request failed (HTTP 418)');
  });
  it('explains refusals', () => {
    expect(explainCode('busy')).toBe('Lo está usando otra persona.');
    expect(explainCode('send_failed', 'PiShock shocker or share is paused (HTTP 503)')).toBe('Está en pausa en PiShock. Reactívalo allí.');
    expect(explainCode('duration_too_short', '300 ms')).toBe('Tu límite de tiempo es más corto que el mínimo de este aparato.');
    expect(explain(new ApiError(502, 'stop_failed', 'PiShock did not answer'))).toBe(
      'El aparato no ha confirmado la parada. PiShock no responde.',
    );
    expect(explain(new TypeError('Failed to fetch'))).toBe('No hay conexión con el servidor. Comprueba tu red.');
  });
});
