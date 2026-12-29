// The panel without a server. The app puts `concurrentHub` in the page it carries, and passes every order on to the hub on
// its cable.
import { CableAnswerSchema, DeviceViewSchema, GrantSchema, type DeviceChange, type MeView, type WornChange } from '@concurrent/core';
import { z } from 'zod';
import { ApiError, HttpClient, type LiveHandlers } from './client';
import { HubDevice } from './hub-device';

/** What the app makes with `addWebMessageListener`, before any script of the page runs. */
export interface ConcurrentHub {
  postMessage(text: string): void;
  onmessage: ((event: { data: string }) => void) | null;
}
declare global {
  interface Window {
    concurrentHub?: ConcurrentHub;
  }
}

const HubMessageSchema = z.union([
  // They are as the server last gave them to the app. It may be newer than this page, and what it adds is left out.
  z.object({ devices: z.array(DeviceViewSchema.strip().extend({ grant: GrantSchema.strip() })) }),
  z.object({ device: z.string(), answer: CableAnswerSchema }),
]);

/** Only what Control needs. The rest would need the server, and fails here as it does without a network. */
export class OfflineClient extends HttpClient {
  readonly kind = 'offline';
  private readonly onHub = new Map<string, HubDevice>();
  private readonly known: Promise<void>;

  constructor(hub: ConcurrentHub) {
    super(async () => null, async () => Promise.reject(new TypeError('Offline')));
    this.known = new Promise((resolve) => {
      hub.onmessage = ({ data }) => {
        const message = HubMessageSchema.parse(JSON.parse(data));
        if ('answer' in message) return this.onHub.get(message.device)?.answer(message.answer.n, message.answer.ok);
        const views = message.devices;
        for (const [id, device] of this.onHub) if (!views.some((view) => view.id === id)) this.onHub.delete(id), device.renew({ ...device.device(), online: false });
        for (const view of views) {
          const device = this.onHub.get(view.id);
          if (device) device.renew(view);
          else this.onHub.set(view.id, new HubDevice(hub, view));
        }
        resolve();
      };
    });
    const leave = () => this.onHub.forEach((device) => device.leave());
    addEventListener('pagehide', leave);
    document.addEventListener('visibilitychange', () => document.hidden && leave());
    hub.postMessage(JSON.stringify({ hello: true }));
  }

  private get(id: string) {
    const device = this.onHub.get(id);
    if (!device) throw new ApiError(404, 'device_not_found');
    return device;
  }
  /** Nobody signs in here, so there is no account to show or to keep anything for. */
  async me(): Promise<MeView> {
    return { actor: { kind: 'guest', id: 'offline', expires: Number.MAX_SAFE_INTEGER }, spaces: [], warn: null };
  }
  async devices() {
    await this.known;
    return [...this.onHub.values()].map((device) => device.device());
  }
  async device(id: string) {
    return this.get(id).device();
  }
  async updateDevice(id: string, change: DeviceChange) {
    this.get(id).change(change);
    return this.device(id);
  }
  async wear(_spaceId: string, { on = [], off = [] }: WornChange) {
    const all = [...on, ...off].map((id) => [this.get(id), on.includes(id)] as const);
    for (const [device, worn] of all) device.change({ worn });
    return all.map(([device]) => device.device());
  }
  async stop(id: string) {
    return this.get(id).stop();
  }
  live(id: string, handlers: LiveHandlers) {
    return this.get(id).join(handlers);
  }
}
