/** The apps a callout line can name. Anything else in a line is left alone. */
const KNOWN_APPS = ["Zomato", "Swiggy"] as const;

function mentions(sentence: string, name: string): boolean {
  return new RegExp(`\\b${name}\\b`).test(sentence);
}

/**
 * A callout line about an app shows only when that app is picked. A sentence that names an app
 * and none of the picked apps (for example "Swiggy figures after 1 Dec haven't come in yet." while
 * only Zomato is picked) is dropped. A sentence naming no app, or naming a picked app, stays. Every
 * page's callout goes through this, so the pages behave the same. With no apps given (nothing to
 * compare to) every sentence stays.
 */
export function notesForPickedApps(
  notes: readonly (string | undefined)[],
  pickedNames: readonly string[],
): string[] {
  const kept: string[] = [];
  for (const note of notes) {
    if (!note) continue;
    if (pickedNames.length === 0) {
      kept.push(note);
      continue;
    }
    const sentences = note.split(/(?<=[.!?])\s+(?=[A-Z])/);
    const shown = sentences.filter((sentence) => {
      const named = [...KNOWN_APPS, ...pickedNames].filter((name) => mentions(sentence, name));
      return named.length === 0 || named.some((name) => pickedNames.includes(name));
    });
    if (shown.length > 0) kept.push(shown.join(" "));
  }
  return kept;
}
