import { z } from 'zod';
import type { FetchLike } from '@concurrent/core';
import { USER_AGENT } from './http.ts';

const Answer = z.object({ IsError: z.boolean(), Message: z.string().nullish() });
const CONNECT_MS = 3000;
const ANSWER_MS = 600;
const IDLE_MS = 30_000;

/**
 * One connection to PiShock's real-time broker. It answers every message in order. After an error, a missing
 * answer or 30 s without use it closes and never opens again.
 *
 * The URL carries the username and the key, so nothing thrown in here leaves this file.
 */
export class Broker {
  /** Messages waiting for their answer, oldest first. */
  readonly #waiting: ((ok: boolean) => void)[] = [];
  #idle: ReturnType<typeof setTimeout> | undefined;
  #open = true;

  private constructor(private readonly socket: WebSocket) {
    socket.accept();
    socket.addEventListener('message', (event) => this.#answer(event.data));
    socket.addEventListener('close', () => this.close());
    socket.addEventListener('error', () => this.close());
  }

  /** Null when the broker cannot be used. */
  static async connect(fetch: FetchLike, url: string): Promise<Broker | null> {
    // An abort also cuts a socket that is already open, so the limit is lifted once connected.
    const limit = new AbortController();
    const timer = setTimeout(() => limit.abort(), CONNECT_MS);
    try {
      const response = await fetch(url, { headers: { Upgrade: 'websocket', 'User-Agent': USER_AGENT }, signal: limit.signal });
      if (!response.webSocket) return null;
      const broker = new Broker(response.webSocket);
      // Wrong credentials are only reported after the connection opens.
      return (await broker.#ask({ Operation: 'PING' }, CONNECT_MS)) ? broker : null;
    } catch {
      return null;
    } finally {
      clearTimeout(timer);
    }
  }

  get open() {
    return this.#open;
  }

  /** True once the broker says it published the command. It does not say whether the hub got it. */
  publish(Target: string, Body: object): Promise<boolean> {
    return this.#ask({ Operation: 'PUBLISH', PublishCommands: [{ Target, Body }] });
  }

  /** Keeps the connection from closing for lack of use. */
  ping(): Promise<boolean> {
    return this.#ask({ Operation: 'PING' });
  }

  #ask(message: object, limitMs = ANSWER_MS): Promise<boolean> {
    if (!this.#open) return Promise.resolve(false);
    clearTimeout(this.#idle);
    this.#idle = setTimeout(() => this.close(), IDLE_MS);
    return new Promise((resolve) => {
      const late = setTimeout(() => this.close(), limitMs);
      this.#waiting.push((ok) => {
        clearTimeout(late);
        resolve(ok);
      });
      try {
        this.socket.send(JSON.stringify(message));
      } catch {
        this.close();
      }
    });
  }

  #answer(data: unknown) {
    let answer: z.infer<typeof Answer>;
    try {
      answer = Answer.parse(JSON.parse(String(data)));
    } catch {
      return;
    }
    if (answer.IsError) this.close();
    else if (/^(PONG|Publish successful)/.test(answer.Message ?? '')) this.#waiting.shift()?.(true);
  }

  close() {
    if (!this.#open) return;
    this.#open = false;
    clearTimeout(this.#idle);
    for (const settle of this.#waiting.splice(0)) settle(false);
    try {
      this.socket.close(1000);
    } catch {
      /* Already closed. */
    }
  }
}
