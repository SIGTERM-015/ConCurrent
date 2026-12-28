import type { Status } from './status';

// Everything ConCurrent does today, with its status. The roadmap reads this list.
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
			'Daily nightly builds at 20:00 Madrid from main and manual stable promotions from the latest nightly commit, with checksums and build provenance.',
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
		summary: 'Slide, rings, tap, random, rhythms and games for vibration, sound and shock, with live WebSocket state and several devices at once.',
		status: 'built',
		page: 'using/control',
	},
	{
		name: 'Sharing with grants',
		summary:
			'Personal invitations and public links with per-device limits or no limits, individual switches, pause everyone, a vibration before a shock, a history of who used the device, and wearing notifications.',
		status: 'built',
		page: 'using/sharing',
	},
	{
		name: 'Sign-in with Clerk',
		summary: 'Discord and email on our servers; self-hosters choose their own methods in Clerk. Public links need no account.',
		status: 'built',
		page: 'deploy',
	},
	{
		name: 'Webhooks, API and MCP',
		summary: 'Signed inbound webhooks, scoped API keys, a REST API described by OpenAPI, and an MCP server, all behind the same grant check.',
		status: 'built',
		page: 'integrations',
	},
	{
		name: 'Mini-games',
		summary: 'Roulette and Guess in the web app, operating within the player’s grant.',
		status: 'built',
		page: 'mini-games',
	},
	{
		name: 'Web app, Android and iPhone button',
		summary: 'Installable web app in English and Spanish, two-channel Android app with home-screen widgets and worn notification, and an iPhone button through Shortcuts.',
		status: 'built',
		page: 'android-widgets',
	},
	{
		name: 'Hub on a USB cable',
		summary: 'An Android phone drives a PiShock hub over USB with the screen off, passes on what the server sends, and opens the full Control panel without internet.',
		status: 'built',
		page: 'android-widgets',
	},
	{
		name: 'Heart-rate rules',
		summary: 'A Bluetooth heart-rate band drives the print: with each beat, growing with it, or past a limit. Tested with a simulated band only.',
		status: 'built',
		page: 'integrations',
	},
];
