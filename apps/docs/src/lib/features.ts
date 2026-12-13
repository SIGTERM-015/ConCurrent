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
		summary: 'One Cloudflare Worker on Hono. /healthz reports the deployed version and its channel.',
		status: 'built',
		page: 'quick-start',
	},
	{
		name: 'Remote control',
		summary: 'One-thumb control of vibrate, sound and shock, with presets, live feedback and an emergency stop.',
		status: 'planned',
		page: 'concepts',
	},
	{
		name: 'Sharing with grants',
		summary:
			'Members and guests get a grant per shocker: modes, caps, cooldown, time windows and an expiry.',
		status: 'planned',
		page: 'concepts',
	},
	{
		name: 'Sign-in with Clerk',
		summary: 'Discord, Google, email and password, and passkeys. Guests need no account.',
		status: 'planned',
		page: 'concepts',
	},
	{
		name: 'Webhooks, API and MCP',
		summary: 'Inbound webhooks, a REST API described by OpenAPI, and an MCP server, behind the same grant check.',
		status: 'planned',
		page: 'integrations',
	},
	{
		name: 'Heart-rate rules',
		summary: 'Readings from a heart-rate band trigger rules, such as a vibration above 140 bpm.',
		status: 'planned',
		page: 'integrations',
	},
	{
		name: 'Mini-games',
		summary: 'Russian roulette and guess the intensity, always inside the grant of whoever plays.',
		status: 'planned',
		page: 'mini-games',
	},
	{
		name: 'Web app and widgets',
		summary: 'An installable web app and home-screen widgets for Android and iOS.',
		status: 'planned',
		page: 'android-widgets',
	},
];
