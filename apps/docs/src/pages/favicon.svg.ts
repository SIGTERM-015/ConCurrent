import type { APIRoute } from 'astro';
import { CHANNEL } from '../../site.mjs';
import stable from '../../../web/public/icon.svg?raw';
import nightly from '../../../web/public/nightly/icon.svg?raw';

/** The icon of the app of this version. */
export const GET: APIRoute = () => new Response(CHANNEL === 'nightly' ? nightly : stable, { headers: { 'Content-Type': 'image/svg+xml' } });
