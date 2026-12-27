import { invitationCode } from '@concurrent/core';
import type { Context } from 'hono';
import type { AppEnv } from './access';
import { previewOf } from './resources';
import { channelOf } from './version';

/** The web app, with what a chat shows next to a link to it: a picture, and on an invitation who sends it. */
export async function page(c: Context<AppEnv>) {
  if (!c.env.ASSETS) return c.notFound();
  const { origin, pathname } = new URL(c.req.url);
  const code = invitationCode(/^\/g\/([^/]+)\/?$/.exec(pathname)?.[1] ?? '');
  // The page must open even when the database does not answer.
  const invitation = code ? await previewOf(c.env.DB, code).catch(() => null) : null;
  // Every invitation is the same file, so the version a browser has says nothing about its title.
  const found = await c.env.ASSETS.fetch(code ? new Request(origin + '/') : c.req.raw);
  const set = (property: string, content: string) =>
    [`meta[property="og:${property}"]`, { element: (el: Element) => void el.setAttribute('content', content) }] as const;
  const page = new HTMLRewriter().on(...set('image', origin + '/og.jpg'));
  // The same build is a nightly today and stable tomorrow, so what tells them apart is not in it.
  const stable = channelOf(c.env.VERSION) === 'stable';
  if (!stable) {
    page.on('html', { element: (el) => void el.setAttribute('data-channel', 'nightly') });
    page.on('link[rel="manifest"], link[rel="icon"], link[rel="apple-touch-icon"]', {
      element: (el) => void el.setAttribute('href', '/nightly' + el.getAttribute('href')),
    });
  }
  if (invitation) {
    const { ownerName, devices } = invitation;
    // Some apps ask from the phone, in its language. The ones that ask from a server do not say, and get English.
    const spanish = /^es\b/i.test(c.req.header('Accept-Language') ?? '');
    const names = new Intl.ListFormat(spanish ? 'es' : 'en').format(devices);
    page.on(...set('title', spanish ? (ownerName ? `${ownerName} te ha invitado` : 'Te han invitado') : ownerName ? `${ownerName} invited you` : 'You are invited'));
    page.on(...set('description', spanish ? `Abre el enlace para controlar ${names}.` : `Open the link to control ${names}.`));
  }
  const response = page.transform(found);
  if (!code && stable) return response;
  const headers = new Headers(response.headers);
  // The tag is of the file, which says nothing about what was filled in.
  headers.delete('ETag');
  if (code) headers.set('Cache-Control', 'no-store');
  return new Response(response.body, { status: response.status, headers });
}
