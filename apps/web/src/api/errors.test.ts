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
    expect(explainCode('send_failed', 'The cable phone is not connected')).toBe('El USB no está conectado.');
    expect(explainCode('send_failed', 'The cable phone did not answer')).toBe('El USB no responde.');
    expect(explainCode('send_failed', 'No account is linked')).toBe('El Wi-Fi no está conectado.');
    expect(explainCode('stop_failed', 'The hub did not take the order')).toBe('El aparato no ha confirmado la parada. El hub no ha recibido la orden.');
  });
  it('says what is wrong with a hub of this server, which has no provider', () => {
    expect(explainCode('send_failed', 'The hub is offline')).toBe('El hub no está conectado.');
    expect(explainCode('stop_failed', 'The hub did not answer')).toBe('El aparato no ha confirmado la parada. El hub no responde.');
  });
  it('says that the hub is offline, or that the account cannot be read, in the language of the page', () => {
    expect(explainCode('send_failed', 'OpenShock hub is offline')).toBe('El hub no está conectado a OpenShock.');
    expect(explainCode('stop_failed', 'Stored credentials cannot be read')).toBe('El aparato no ha confirmado la parada. Los datos guardados de la cuenta no se pueden leer. Escríbelos otra vez.');
  });
  it('shows a reason it does not know as it came', () => {
    expect(explainReason('PiShock request failed (HTTP 418)')).toBe('El proveedor dice: PiShock request failed (HTTP 418)');
  });
  it('explains refusals', () => {
    expect(explainCode('busy')).toBe('Lo está usando otra persona.');
    expect(explainCode('intensity_exceeded')).toBe('Tu límite de intensidad es más bajo.');
    expect(explainCode('duration_exceeded')).toBe('Tu límite de tiempo es más corto.');
    expect(explainCode('send_failed', 'PiShock shocker or share is paused (HTTP 503)')).toBe('Está en pausa en PiShock. Reactívalo allí.');
    expect(explainCode('duration_too_short', '300 ms')).toBe('Tu límite de tiempo es más corto que el mínimo de este aparato.');
    expect(explain(new ApiError(502, 'stop_failed', 'PiShock did not answer'))).toBe(
      'El aparato no ha confirmado la parada. PiShock no responde.',
    );
    expect(explain(new TypeError('Failed to fetch'))).toBe('No hay conexión con el servidor. Comprueba tu red.');
  });
});
