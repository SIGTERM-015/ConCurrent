import type { DriverDependencies, DriverResult, FetchLike } from '@concurrent/core';

export const USER_AGENT = 'ConCurrent/0.1 (+https://github.com/SIGTERM-015/ConCurrent)';

/** What a status code means to a person. Falls back to the generic text in `httpError`. */
export type StatusTexts = Readonly<Record<number, string>>;

/** Never includes headers, tokens, share codes or the response body, which may echo credentials. */
export function httpError(status: number, provider: string, texts: StatusTexts = {}): { ok: false; error: string } {
  const text =
    texts[status] ??
    (status === 401
      ? 'authentication failed'
      : status === 403
        ? 'permission denied'
        : status === 404
          ? 'shocker not found'
          : status === 429
            ? 'rate limited'
            : status >= 500
              ? 'server error'
              : 'request failed');
  return { ok: false, error: `${provider} ${text} (HTTP ${status})` };
}

/** One provider account over HTTP: its address, headers and error texts. */
export class ProviderHttp {
  readonly #fetch: FetchLike;
  readonly #base: string;

  constructor(
    private readonly provider: string,
    defaultBase: string,
    private readonly headers: Record<string, string>,
    private readonly texts: StatusTexts,
    deps: DriverDependencies,
  ) {
    this.#base = (deps.baseUrl ?? defaultBase).replace(/\/+$/, '');
    this.#fetch = deps.fetch ?? ((input, init) => fetch(input, init));
  }

  async #request(method: string, path: string, body?: unknown): Promise<Response | { ok: false; error: string }> {
    try {
      const response = await this.#fetch(this.#base + path, {
        method,
        headers: {
          Accept: 'application/json',
          'User-Agent': USER_AGENT,
          ...this.headers,
          ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
        },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      });
      return response.ok ? response : httpError(response.status, this.provider, this.texts);
    } catch {
      return { ok: false, error: `${this.provider} did not answer` };
    }
  }

  async post(path: string, body: unknown): Promise<DriverResult> {
    const response = await this.#request('POST', path, body);
    return response instanceof Response ? { ok: true } : response;
  }

  /** `parse` throws when the answer is not what the provider documents. */
  async get<T>(path: string, parse: (json: unknown) => T): Promise<{ ok: true; data: T } | { ok: false; error: string }> {
    const response = await this.#request('GET', path);
    if (!(response instanceof Response)) return response;
    try {
      return { ok: true, data: parse(await response.json()) };
    } catch {
      return { ok: false, error: `${this.provider} sent an unexpected answer` };
    }
  }
}
