import { hex } from '@concurrent/integrations';

const encoder = new TextEncoder();

export const base64url = (bytes: ArrayBuffer | Uint8Array) =>
  btoa(String.fromCharCode(...new Uint8Array(bytes))).replace(/=/g, '').replace(/\+/g, '-').replace(/\//g, '_');
/** Throws at anything else, the padding and the letters of plain base64 included. */
export function fromBase64url(text: string) {
  if (!/^[\w-]+$/.test(text)) throw new Error('Not base64url');
  return Uint8Array.from(atob(text.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));
}

export const hashSecret = async (secret: string) => hex(await crypto.subtle.digest('SHA-256', encoder.encode(secret)));
export const newSecret = (prefix = '') => prefix + base64url(crypto.getRandomValues(new Uint8Array(32)));
