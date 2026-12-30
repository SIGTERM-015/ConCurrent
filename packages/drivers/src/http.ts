import type { DriverDependencies, FetchLike } from '@concurrent/core';

export const USER_AGENT = 'ConCurrent/0.1 (+https://github.com/SIGTERM-015/ConCurrent)';

type Texts = Readonly<Record<number, string>>;
/**
 * What a status code means to a person. `refusals` are limits and pauses that somebody set in the provider. Others get a generic
 * text. With `limited`, it is known that a 429 of this provider is the answer to another try a moment later too.
 */
export type StatusTexts = { refusals: Texts; failures?: Texts; limited?: true };

/**
 * As `DriverResult`. With `unsure`, a command that failed may have got there all the same. With `refused`, somebody does not
 * want it, so no other way may play it either. With `limited`, which only OpenShock says, the account has no
 * requests left for now, and another try a moment later gets the same.
 */
export type SendResult = { ok: true } | SendFailure;
export type SendFailure = { ok: false; error: string; unsure?: true; refused?: true; limited?: true };
/** The number of a shocker. Null when the provider answered and does not say it, as of one that somebody shares. */
export type NumberResult = { ok: true; number: number | null } | { ok: false; error: string };

/** Never includes headers, tokens, share codes or the response body, which may echo credentials. */
function httpError(status: number, provider: string, { refusals, failures = {}, limited }: StatusTexts): SendFailure {
  const failure = (text: string) => ({ ok: false as const, error: `${provider} ${text} (HTTP ${status})` });
  const refusal = refusals[status];
  if (refusal) return { ...failure(refusal), refused: true };
  const known = failures[status];
  if (known) return failure(known);
  if (status >= 500) return { ...failure('server error'), unsure: true };
  if (status === 429) return { ...failure('rate limited'), ...(limited && { limited }) };
  return failure(status === 401 ? 'authentication failed' : status === 404 ? 'shocker not found' : 'request failed');
}

/** One provider account over HTTP: its address, headers and error texts. */
export class ProviderHttp {
  readonly fetch: FetchLike;
  readonly #base: string;

  constructor(
    private readonly provider: string,
    defaultBase: string,
    private readonly headers: Record<string, string>,
    private readonly texts: StatusTexts,
    deps: DriverDependencies,
  ) {
    this.#base = (deps.baseUrl ?? defaultBase).replace(/\/+$/, '');
    this.fetch = deps.fetch ?? ((input, init) => fetch(input, init));
  }

  async #request(method: string, path: string, body?: unknown): Promise<Response | SendFailure> {
    try {
      const response = await this.fetch(this.#base + path, {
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
      return { ok: false, error: `${this.provider} did not answer`, unsure: true };
    }
  }

  async post(path: string, body: unknown): Promise<SendResult> {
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
