// The way from the relay to the server, with the secret of each key. The secrets are only in the memory of this page: whoever opens
// it again gets others, and the ones before end.
import { ApiError, openSocket, type ApiClient } from '../api/client';
import type { CableKey } from './keys';
import type { CableHandlers, Server } from './relay';

const path = (device: string) => `/api/v1/devices/${encodeURIComponent(device)}`;
/** Any other 404 is of a server that does not know this address yet, or not any more, while it changes its version. */
const GONE = ['key_not_found', 'device_not_found'];

export class CableServer implements Server {
  private api: ApiClient | null = null;
  private readonly secrets = new Map<string, Promise<string>>();

  signIn(api: ApiClient) {
    this.api = api;
  }
  /** The secret that came with a new key. */
  learn(id: string, secret: string) {
    this.secrets.set(id, Promise.resolve(secret));
  }
  knows({ id }: CableKey) {
    return this.secrets.has(id);
  }
  /** Only for the page that has the port: another secret would take the relay away from it. */
  private secretOf({ id, device }: CableKey) {
    const known = this.secrets.get(id);
    if (known) return known;
    const asked = this.api!.renewKey(device, id).then(({ secret }) => secret);
    this.secrets.set(id, asked);
    asked.catch(() => this.forget(id, asked));
    return asked;
  }
  private forget(id: string, secret: Promise<string>) {
    if (this.secrets.get(id) === secret) this.secrets.delete(id);
  }

  open(key: CableKey, { onOpen, onMessage, onClose }: CableHandlers): ReturnType<Server['open']> {
    let socket: WebSocket | null = null;
    let closed = false;
    this.secretOf(key).then(
      (secret) => {
        if (closed) return;
        socket = openSocket(path(key.device) + '/cable', secret);
        socket.onopen = onOpen;
        socket.onmessage = ({ data }) => {
          let message: unknown;
          try {
            message = JSON.parse(data);
          } catch {
            return;
          }
          onMessage(message);
        };
        socket.onclose = ({ code }) => onClose(code);
      },
      () => closed || onClose(1006),
    );
    return {
      send: (answer) => socket?.readyState === WebSocket.OPEN && socket.send(JSON.stringify(answer)),
      close: () => ((closed = true), socket?.close(1000)),
    };
  }

  async takes(key: CableKey) {
    try {
      const known = this.secrets.get(key.id);
      if (known) {
        const { status } = await fetch(path(key.device), { headers: { authorization: `Bearer ${await known}` }, cache: 'no-store', signal: AbortSignal.timeout(10_000) });
        if (status !== 401) return true;
        // The key is gone, or only has another secret by now. Its owner can tell.
        this.forget(key.id, known);
      }
      await this.secretOf(key);
      return true;
    } catch (error) {
      // Without a network nobody said no.
      return !(error instanceof ApiError && GONE.includes(error.code));
    }
  }
}
