import type { Status } from './status';

// Everything ConCurrent does or will do, with its status today. The landing page and the roadmap both read this
// list, so a feature moves from planned to built by editing one line here.
export interface Feature {
	name: string;
	summary: string;
	status: Status;
	page?: string;
}

export const FEATURES: Feature[] = [
	{
		name: 'Release pipeline',
		summary:
			'Nightly builds from main, stable releases built from the latest nightly commit, with checksums and build provenance.',
		status: 'built',
		page: 'releases',
	},
	{
		name: 'Worker and health check',
		summary: 'One Cloudflare Worker on Hono serving the API, Durable Object sessions and static web assets.',
		status: 'built',
		page: 'quick-start',
	},
	{
		name: 'Remote control',
		summary: 'One-thumb hold control of vibrate, sound and shock, with rhythms, live WebSocket state and several devices at once.',
		status: 'built',
		page: 'concepts',
	},
	{
		name: 'Sharing with grants',
		summary:
			'Members and guests get a grant per shocker: modes, caps, cooldown, weekly UTC schedule and an expiry.',
		status: 'built',
		page: 'concepts',
	},
	{
		name: 'Sign-in with Clerk',
		summary: 'Discord, Google, email and password, and passkeys via CLERK_PUBLISHABLE_KEY. Guests need no account.',
		status: 'built',
		page: 'deploy',
	},
	{
		name: 'Webhooks, API and MCP',
		summary: 'Inbound webhooks, a REST API described by OpenAPI, and an MCP server, behind the same grant check.',
		status: 'built',
		page: 'integrations',
	},
	{
		name: 'Mini-games',
		summary: 'Russian roulette and guess the intensity in the web app, operating within the player’s grant.',
		status: 'built',
		page: 'mini-games',
	},
	{
		name: 'Web app and widgets',
		summary: 'Installable web app in Spanish and English, an Android app with a home-screen widget, and a one-tap button for iPhone through Shortcuts.',
		status: 'built',
		page: 'android-widgets',
	},
	{
		name: 'Heart-rate rules',
		summary: 'The pulse of a Bluetooth heart-rate band drives the print: with each beat, growing with it, or past a limit.',
		status: 'built',
		page: 'integrations',
	},
];
