// How much of what a page or a feature describes exists today. Every badge on the site reads this table.
export const STATUS = {
	planned: { label: 'Planned', hint: 'Designed, not built yet.' },
	partial: { label: 'Partly built', hint: 'Some of this exists today. The rest is the design the code is heading to.' },
	built: { label: 'Built', hint: 'In the code today.' },
} as const;

export type Status = keyof typeof STATUS;
