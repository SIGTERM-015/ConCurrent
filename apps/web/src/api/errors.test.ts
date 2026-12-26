import { describe, expect, it } from 'vitest';
import { ApiError } from './client';
import { explain, explainCode, explainReason } from './errors';

describe('what went wrong, in Spanish', () => {
  it('translates the reasons the drivers give', () => {
    expect(explainReason('PiShock authentication failed (HTTP 401)')).toBe('PiShock no reconoce el usuario o la clave.');
    expect(explainReason('OpenShock authentication failed (HTTP 401)')).toBe('OpenShock no reconoce ese token.');
    expect(explainReason('OpenShock token lacks the permission to use shockers (HTTP 403)')).toBe(
      'Al token de OpenShock le falta el permiso shockers.use.',
    );
    expect(explainReason('PiShock hub needs V3 firmware (HTTP 406)')).toBe('El hub necesita el firmware V3. Actualízalo en PiShock.');
    expect(explainReason('PiShock share must allow vibration, because stopping uses it (HTTP 405)')).toBe(
      'El código para compartir de PiShock tiene que permitir la vibración: hace falta para parar.',
    );
    expect(explainReason('PiShock did not answer')).toBe('PiShock no responde.');
  });
  it('shows a reason it does not know as it came', () => {
    expect(explainReason('PiShock request failed (HTTP 418)')).toBe('El proveedor dice: PiShock request failed (HTTP 418)');
  });
  it('explains refusals', () => {
    expect(explainCode('busy')).toBe('Otra persona lo está usando ahora mismo.');
    expect(explainCode('send_failed', 'PiShock shocker or share is paused (HTTP 503)')).toBe('Está en pausa en PiShock. Reactívalo allí.');
    expect(explainCode('duration_too_short', '300 ms')).toBe('Tu límite de tiempo es más corto que un pulso de este aparato.');
    expect(explain(new ApiError(502, 'stop_failed', 'PiShock did not answer'))).toBe(
      'No he podido confirmar la parada. PiShock no responde.',
    );
    expect(explain(new TypeError('Failed to fetch'))).toBe('No llego al servidor. Comprueba tu conexión.');
  });
});
