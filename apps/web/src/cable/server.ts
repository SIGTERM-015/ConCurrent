// The way from the relay to the server.
import { openSocket } from '../api/client';
import type { Server } from './relay';

const path = (device: string) => `/api/v1/devices/${encodeURIComponent(device)}`;

export const server: Server = {
  open({ device, secret }, { onOpen, onMessage, onClose }) {
    const socket = openSocket(path(device) + '/cable', secret);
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
    return {
      send: (answer) => socket.readyState === WebSocket.OPEN && socket.send(JSON.stringify(answer)),
      close: () => socket.close(1000),
    };
  },
  async takes({ device, secret }) {
    try {
      const { status } = await fetch(path(device), { headers: { authorization: `Bearer ${secret}` }, cache: 'no-store', signal: AbortSignal.timeout(10_000) });
      return status !== 401;
    } catch {
      // Without a network nobody said no.
      return true;
    }
  },
};
