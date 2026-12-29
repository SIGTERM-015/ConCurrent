// What is new for people. Each release brings it in /news.json, which scripts/news.mjs writes. A build that is no release has none.
import { z } from 'zod';
import { storedText } from '../ui/stored';

const Text = z.object({ title: z.string(), text: z.string() });
const NewsSchema = z.array(z.object({ version: z.string(), on: z.iso.date(), news: z.array(z.object({ es: Text, en: Text })) }));
/** By release, the newest first. */
export type News = z.infer<typeof NewsSchema>;

const seen = storedText('concurrent-news');
/** Whether this browser has not shown the newest. */
export const unread = (all: News) => all.length > 0 && seen.read() !== all[0]!.version;
export const markRead = (all: News) => all.length > 0 && seen.write(all[0]!.version);

/** None when there is no such file, for which the server answers with the page. */
export const readNews = (): Promise<News> => fetch('/news.json').then(async (response) => NewsSchema.parse(await response.json())).catch(() => []);
