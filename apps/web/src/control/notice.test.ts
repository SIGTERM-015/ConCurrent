import { expect, it } from 'vitest';
import type { ApiClient } from '../api/client';
import { explain } from '../api/errors';
import { subscribe } from './notice';

it('does not take a push service that fails for something that was stopped', async () => {
  const pushManager = {
    getSubscription: async () => null,
    subscribe: async () => Promise.reject(new DOMException('Registration failed - push service error', 'AbortError')),
  };
  const failed = await subscribe({ pushKey: async () => 'key' } as unknown as ApiClient, { pushManager } as unknown as ServiceWorkerRegistration).catch(explain);
  expect(failed).toBe('El servicio de notificaciones del navegador no responde. Inténtalo otra vez.');
});
