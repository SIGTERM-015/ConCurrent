import type { FetchLike } from '@concurrent/core';

export interface RecordedRequest {
  method: string;
  url: string;
  headers: Record<string, string>;
  body: unknown;
  rawBody: string | null;
}

export type FakeHandler = (
  req: RecordedRequest,
  index: number,
) => Response | Promise<Response>;

export interface FakeHttpServer {
  fetch: FetchLike;
  requests: RecordedRequest[];
}

function normalizeHeaders(headersInit: HeadersInit | undefined): Record<string, string> {
  const result: Record<string, string> = {};
  if (!headersInit) {
    return result;
  }
  const h = new Headers(headersInit);
  h.forEach((value, key) => {
    result[key] = value;
  });
  return result;
}

export function createFakeServer(handler: FakeHandler): FakeHttpServer {
  const requests: RecordedRequest[] = [];

  const fetchImpl: FetchLike = async (input, init) => {
    const url =
      typeof input === 'string'
        ? input
        : input instanceof URL
          ? input.toString()
          : input.url;
    const method = (
      init?.method ?? (input instanceof Request ? input.method : 'GET')
    ).toUpperCase();
    const headers = normalizeHeaders(
      init?.headers ?? (input instanceof Request ? input.headers : undefined),
    );

    let rawBody: string | null = null;
    if (typeof init?.body === 'string') {
      rawBody = init.body;
    } else if (input instanceof Request && init?.body === undefined) {
      const text = await input.clone().text();
      rawBody = text.length > 0 ? text : null;
    }

    let body: unknown = null;
    if (rawBody !== null) {
      try {
        body = JSON.parse(rawBody);
      } catch {
        body = rawBody;
      }
    }

    const recorded: RecordedRequest = {
      method,
      url,
      headers,
      body,
      rawBody,
    };
    const index = requests.length;
    requests.push(recorded);
    return await handler(recorded, index);
  };

  return { fetch: fetchImpl, requests };
}

export function jsonResponse(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

export function textResponse(text: string, status = 200): Response {
  return new Response(text, {
    status,
    headers: { 'Content-Type': 'text/plain' },
  });
}
