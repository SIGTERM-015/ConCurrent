import { expect } from 'vitest';
import { uuid } from './worker.mjs';

// An OpenShock server of somebody's own: an address that a person typed, and that this server calls with their token.
export const HOME = 'https://shock.example:8443';
export const TOKEN = 'their-secret-token';
/** How its shocker is called by radio. */
export const NUMBER = 777;
/** An answer that begins and never ends. */
export const endless = () => new Response(new ReadableStream({ start: (c) => c.enqueue(new TextEncoder().encode('{"message":"Open')) }));
export const never = () => new Promise(() => {});

export function theirs(b) {
  /** Every request that reached a server of somebody: its method, its address, and the token that it had. */
  const heard = [];
  const say = (path, answer, server = HOME) => (b.w.provider.documents[server + path] = (request) => (heard.push([request.method, request.url, request.headers.get('Open-Shock-Token')]), answer(request)));
  /** Stands in for the real one. */
  function publish(server = HOME) {
    heard.length = 0;
    b.w.provider.documents = {};
    b.w.provider.reads.length = 0;
    say('/1', () => Response.json({ message: 'OpenShock', data: { version: '4.0.0' } }), server);
    say('/1/shockers/own', () => Response.json({ data: [{ name: 'Hub', shockers: [{ id: uuid, name: 'Collar', isPaused: false, rfId: NUMBER }] }] }), server);
    say('/1/shockers/shared', () => Response.json({ data: [] }), server);
    say('/1/shockers/' + uuid, () => Response.json({ data: { device: uuid, rfId: NUMBER, model: 'PetTrainer' } }), server);
    say('/2/devices/' + uuid + '/lcg', () => Response.json({}), server);
    say('/2/shockers/control', () => Response.json({}), server);
  }
  const store = (f, server, status = 201) => b.w.json(f.space + '/connections', b.w.owner, 'POST', { label: 'Mine', account: { kind: 'openshock', apiToken: TOKEN, ...(server && { server }) } }, status);
  /** A device that is linked to an account there. */
  async function linked() {
    publish();
    const f = await b.w.fixture();
    const connection = await store(f, HOME);
    expect(await b.w.json(f.device + '/link', b.w.owner, 'PUT', { connectionId: connection.id, remoteId: uuid })).toMatchObject({ ways: [{ way: 'wifi', online: true }] });
    b.w.provider.reset();
    return { ...f, connection };
  }
  const send = (f, durationMs = 300, status = 200) => b.w.json(f.device + '/commands', b.w.owner, 'POST', { mode: 'vibrate', intensity: 20, durationMs }, status);
  return { heard, say, publish, store, linked, send };
}
