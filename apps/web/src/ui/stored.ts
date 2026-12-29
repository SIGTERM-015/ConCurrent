// What this browser keeps. A browser may refuse to keep anything, and what is there may be from another version or of somebody
// else, so reading never fails and writing says whether it was kept. The keys and what is in them stay as they are: browsers have
// them, and the Android app writes `concurrent-language` and `concurrent-theme` for the panel that it carries.
import type { z } from 'zod';

/** `sessionStorage` is of this tab alone, and ends with it. */
type Place = 'localStorage' | 'sessionStorage';

export const storedText = (key: string, place: Place = 'localStorage') => ({
  read(): string | null {
    try {
      return globalThis[place].getItem(key);
    } catch {
      return null;
    }
  },
  /** Null takes it away. */
  write(value: string | null): boolean {
    try {
      if (value === null) globalThis[place].removeItem(key);
      else globalThis[place].setItem(key, value);
      return true;
    } catch {
      return false;
    }
  },
});

/** The same for more than a word. `nothing` is what it says when there is none, or something that is not of this shape. */
export function storedJson<T>(key: string, schema: z.ZodType<T>, nothing: T, place?: Place) {
  const at = storedText(key, place);
  return {
    read(): T {
      try {
        const { success, data } = schema.safeParse(JSON.parse(at.read()!));
        return success ? data : nothing;
      } catch {
        return nothing;
      }
    },
    write: (value: T | null) => at.write(value === null ? null : JSON.stringify(value)),
  };
}
