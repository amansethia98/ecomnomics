/**
 * The data notes as short bullet points, for a phone. Each note is the same sentence the paragraphs
 * use (the pages build them from their own dates and conditions); here a sentence is cut into one
 * short fact per bullet. A sentence this does not know is still cut at its natural joints and kept,
 * never dropped, so what shows follows the range and the apps exactly as the paragraphs do.
 */
const APP = "(Zomato|Swiggy)";
const re = (source: string) => new RegExp(`^${source}$`);

const cap = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);
const vs = (text: string) => text.replace(/ with /g, " vs ");

type Rule = [RegExp, (match: RegExpExecArray) => string[]];

const SHORT_HEAD: Record<string, string> = {
  "Money figures": "Money",
  "Payout-file figures": "Payout files",
  "Payout figures": "Payout",
};

const RULES: Rule[] = [
  [
    re(`${APP}'s figures after (.+?) haven't come in yet, so (.+)`),
    (m) => [`${m[1]}: nothing after ${m[2]} yet`, ...(m[3] ?? "").split(/,\s+and\s+/).map(cap)],
  ],
  [
    re(`${APP} figures after (.+?) haven't come in yet(?:, so ${APP} is left out)?`),
    (m) => [`${m[1]}: nothing after ${m[2]} yet`, ...(m[3] ? [`${m[3]} left out`] : [])],
  ],
  [
    re(
      `(?:${APP} )?[Pp]ayout figures for (.+?) aren't in yet, so .*? show "Not in yet"(?: on payout cards)?(?:; ${APP} still shows)?`,
    ),
    (m) => [
      `${m[1] ? `${m[1]} payout` : "Payout"}: not in yet for ${m[2]}`,
      ...(m[3] ? [`${m[3]} payout: still shown`] : []),
    ],
  ],
  [
    re(
      "Changes compare (\\d+ days?) only \\((.+?) with (.+?)\\): the other earlier days have no data",
    ),
    (m) => [`Changes compare ${m[1]} only (${m[2]} vs ${m[3]})`],
  ],
  [
    re(`${APP} is left out of the changes(?: \\((.+?)\\))?, as it has no figures on matching days`),
    (m) => [
      `${m[1]} left out of the changes`,
      ...(m[2] ? [cap(m[2]).replace(/^Its /, `${m[1]}'s `)] : []),
      `${m[1]} has no figures on matching days`,
    ],
  ],
  [re("The cards cover all the chosen dates"), () => ["Cards cover all chosen dates"]],
  [
    re(
      `${APP} counts in the changes on (\\d+ days?) only \\((.+?)\\), the days it has on both sides`,
    ),
    (m) => {
      const parts = (m[3] ?? "").split("; ");
      const range = parts.find((part) => / with /.test(part));
      const stop = parts.map((part) => /^its figures stop on (.+)$/.exec(part)?.[1]).find(Boolean);
      return [
        `${m[1]} in the changes: ${m[2]} only${range ? ` (${vs(range)})` : ""}`,
        ...(stop ? [`${m[1]} figures stop on ${stop}`] : []),
      ];
    },
  ],
  [
    re(`No (?:${APP} )?payout files for (.+?), so payout cards leave those days out`),
    (m) => [`No ${m[1] ? `${m[1]} ` : ""}payout files for ${m[2]} (left out)`],
  ],
  [
    re(
      "Payout changes compare (\\d+ days?) only \\((.+?) with (.+?)\\), as there are no payout files for the earlier days",
    ),
    (m) => [
      `Payout changes compare ${m[1]} only (${m[2]} vs ${m[3]})`,
      "No payout files for the earlier days",
    ],
  ],
  [
    re("Payout files cover: (.+)"),
    (m) =>
      (m[1] ?? "").split(" · ").map((part) => {
        const app = new RegExp(`^${APP} (.*)$`).exec(part);
        return app ? `${app[1]}: payout files ${app[2]}` : part;
      }),
  ],
  [
    re(
      `${APP} has no days in (.+?) \\(its newest day is (.+?)\\), so it is left out of every figure on this page`,
    ),
    (m) => [
      `${m[1]}: no days in ${m[2]}`,
      `Newest day is ${m[3]}`,
      `${m[1]} left out of every figure`,
    ],
  ],
  [
    re(`Changes compare ${APP} (.+?) with (.+)`),
    (m) => [`Changes compare ${m[1]}: ${m[2]} vs ${m[3]}`],
  ],
  [
    re("(Money figures|Payout-file figures|Payout figures): (.+)"),
    (m) =>
      (m[2] ?? "")
        .split(/,\s+(?=[A-Z])|;\s+/)
        .map((item) => `${SHORT_HEAD[m[1] ?? ""] ?? m[1]}: ${item}`),
  ],
  [
    re("No data for (.+) in this chart range; the trend line breaks there"),
    (m) => [`No data for ${m[1]} in the chart`, "Trend line breaks there"],
  ],
];

/** A sentence this has no rule for: cut at "; " and ", so " and keep every part. */
function generic(text: string): string[] {
  const lead = new RegExp(`^${APP}: (.*)$`).exec(text);
  const body = lead ? (lead[2] ?? "") : text;
  return body
    .split(/;\s+|,\s+so\s+|,\s+as\s+/)
    .filter(Boolean)
    .map((part) => (lead ? `${lead[1]}: ${part}` : cap(part)));
}

/** One sentence as short bullets. */
export function sentenceBullets(sentence: string): string[] {
  const text = sentence.trim().replace(/\.+$/, "");
  if (!text) return [];
  for (const [pattern, build] of RULES) {
    const match = pattern.exec(text);
    if (match) return build(match);
  }
  return generic(text);
}

/** Every note, sentence by sentence, as bullets without repeats. */
export function noteBullets(notes: readonly string[]): string[] {
  const out: string[] = [];
  for (const note of notes) {
    for (const sentence of note.split(/(?<=[.!?])\s+(?=[A-Z])/)) {
      for (const bullet of sentenceBullets(sentence)) if (!out.includes(bullet)) out.push(bullet);
    }
  }
  return out;
}
