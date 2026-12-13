// A site link to a docs page, under the base path the site is published at.
export const href = (page: string): string => `${import.meta.env.BASE_URL.replace(/\/$/, '')}/${page}/`;
