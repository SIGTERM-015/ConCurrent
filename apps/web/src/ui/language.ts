// Spanish or English. It is settled once per page, so a text can be a constant. Changing it loads the page again.
import { storedText } from './stored';

const chosen = storedText('concurrent-language');

export const LANGUAGES = { es: 'Español', en: 'English' } as const;
export type Language = keyof typeof LANGUAGES;

const isLanguage = (tag: string | null | undefined): tag is Language => tag === 'es' || tag === 'en';

/** What the person chose, or the first of the browser's languages that there is. */
function settle(): Language {
  const saved = chosen.read();
  if (isLanguage(saved)) return saved;
  return navigator.languages.map((tag) => tag.slice(0, 2)).find(isLanguage) ?? 'en';
}

export const language = settle();
/** For dates and numbers. Someone who reads English keeps the format of their own country. */
export const locale = language === 'es' ? 'es-ES' : (navigator.languages.find((tag) => /^en-/.test(tag)) ?? 'en-GB');

/** Every text of the app goes through here, with both languages side by side. */
export const t = <T>(es: T, en: T): T => (language === 'es' ? es : en);

export function setLanguage(next: Language) {
  if (chosen.write(next)) location.reload();
}
