/**
 * The data notes as short bullet points, for a phone. Each note is the same sentence the paragraphs
 * use (the pages build them from their own dates and conditions); here a sentence is cut into one
 * short fact per bullet. A sentence this does not know is still cut at its natural joints and kept,
 * never dropped, so what shows follows the range and the apps exactly as the paragraphs do.
 * Afterwards each fact shows once: repeated facts are dropped, facts that belong to the bullet
 * before them are joined to it, runs of days become one range, and the two apps' matching lines
 * become one bullet.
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
    re(APP + "'s figures after (.+?) haven't come in yet, so (.+)"),
    (m) => [
      m[1] + ": nothing after " + m[2] + " yet",
      ...(m[3] ?? "").split(/,\s+and\s+/).map(cap),
    ],
  ],
  [
    re(APP + " figures after (.+?) haven't come in yet(?:, so " + APP + " is left out)?"),
    (m) => [m[1] + ": nothing after " + m[2] + " yet", ...(m[3] ? [m[3] + " left out"] : [])],
  ],
  [
    re(
      "(?:" +
        APP +
        ' )?[Pp]ayout figures for (.+?) aren\'t in yet, so .*? show "Not in yet"(?: on payout cards)?(?:; ' +
        APP +
        " still shows)?",
    ),
    (m) => [
      (m[1] ? m[1] + " payout" : "Payout") +
        ": not in yet for " +
        m[2] +
        (m[3] ? "; " + m[3] + " payout still shown" : ""),
    ],
  ],
  [
    re(
      "Changes compare (\\d+ days?) only \\((.+?) with (.+?)\\): the other earlier days have no data",
    ),
    (m) => [
      "Changes compare " +
        m[1] +
        " only (" +
        m[2] +
        " vs " +
        m[3] +
        "); the other earlier days have no data",
    ],
  ],
  [re("The cards cover all the chosen dates"), () => ["Cards cover all chosen dates"]],
  [
    re(
      APP +
        " counts in the changes on (\\d+ days?) only \\((.+?)\\), the days it has on both sides",
    ),
    (m) => {
      const parts = (m[3] ?? "").split("; ");
      const range = parts.find((part) => / with /.test(part));
      const stop = parts.map((part) => /^its figures stop on (.+)$/.exec(part)?.[1]).find(Boolean);
      return [
        m[1] +
          " in the changes: " +
          m[2] +
          " only" +
          (range ? " (" + vs(range) + ")" : "") +
          (stop ? "; figures stop on " + stop : ""),
      ];
    },
  ],
  [
    re(APP + " is left out of the changes(?: \\((.+?)\\))?, as it has no figures on matching days"),
    (m) => {
      const stop = /^its figures stop on (.+)$/.exec(m[2] ?? "")?.[1];
      return [
        m[1] +
          " left out of the changes: no figures on matching days" +
          (stop ? "; figures stop on " + stop : ""),
      ];
    },
  ],
  [
    re("No (?:" + APP + " )?payout files for (.+?), so payout cards leave those days out"),
    (m) => ["No " + (m[1] ? m[1] + " " : "") + "payout files for " + m[2] + " (left out)"],
  ],
  [
    re(
      "Payout changes compare (\\d+ days?) only \\((.+?) with (.+?)\\), as there are no payout files for the earlier days",
    ),
    (m) => [
      "Payout changes compare " +
        m[1] +
        " only (" +
        m[2] +
        " vs " +
        m[3] +
        "); no payout files for the earlier days",
    ],
  ],
  [
    re("Payout files cover: (.+)"),
    (m) => [
      "Payout files: " +
        (m[1] ?? "")
          .split(" · ")
          .map((part) => part.replace(new RegExp("^" + APP + " "), "$1 "))
          .join(" · "),
    ],
  ],
  [
    re(
      APP +
        " has no days in (.+?) \\(its newest day is (.+?)\\), so it is left out of every figure on this page",
    ),
    (m) => [
      m[1] + ": no days in " + m[2] + "; newest day is " + m[3] + "; left out of every figure",
    ],
  ],
  [
    re("Changes compare " + APP + " (.+?) with (.+)"),
    (m) => ["Changes compare " + m[1] + ": " + m[2] + " vs " + m[3]],
  ],
  [
    re("(Money figures|Payout-file figures|Payout figures): (.+)"),
    (m) => {
      const head = SHORT_HEAD[m[1] ?? ""] ?? m[1];
      const isApp = (item: string) => new RegExp("^" + APP + " ").test(item);
      const items = (m[2] ?? "").split(/,\s+(?=[A-Z])|;\s+/);
      const perApp = items.filter(isApp);
      const rest = items.filter((item) => !isApp(item));
      return [
        ...(perApp.length ? [head + ": " + perApp.join(" · ")] : []),
        ...rest.map((item) => head + ": " + item),
      ];
    },
  ],
  [
    re("No data for (.+) in this chart range; the trend line breaks there"),
    (m) => ["No data " + collapseDays(m[1] ?? "") + "; the trend line breaks there"],
  ],
];

const MONTH_DAYS = [0, 31, 59, 90, 120, 151, 181, 212, 243, 273, 304, 334];
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** "2 Dec, 3 Dec, 4 Dec and 5 Dec" becomes "2 – 5 Dec" when the days run on one after another. */
export function collapseDays(list: string): string {
  const items = list.split(/,\s*|\s+and\s+/).map((item) => item.trim());
  const days = items.map((item) => /^(\d{1,2}) ([A-Z][a-z]{2})$/.exec(item));
  if (days.length < 3 || days.some((day) => !day)) return list;
  const serial = days.map((day) => {
    const month = MONTHS.indexOf(day?.[2] ?? "");
    return month < 0 ? Number.NaN : (MONTH_DAYS[month] ?? 0) + Number(day?.[1]);
  });
  if (serial.some((value, index) => index > 0 && value !== (serial[index - 1] ?? 0) + 1))
    return list;
  const first = days[0];
  const last = days[days.length - 1];
  return first?.[2] === last?.[2]
    ? first?.[1] + " – " + last?.[1] + " " + last?.[2]
    : first?.[1] + " " + first?.[2] + " – " + last?.[1] + " " + last?.[2];
}

/** A sentence this has no rule for: cut at "; " and ", so " and keep every part. */
function generic(text: string): string[] {
  const lead = new RegExp("^" + APP + ": (.*)$").exec(text);
  const body = lead ? (lead[2] ?? "") : text;
  return body
    .split(/;\s+|,\s+so\s+|,\s+as\s+/)
    .filter(Boolean)
    .map((part) => (lead ? lead[1] + ": " + part : cap(part)));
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

const APPS = ["Zomato", "Swiggy"] as const;
const NAMES = APPS.join("|");

/** A bullet that continues the one before it: joined to it with "; ". */
const CONTINUES = /^(?:it|they|its|this|these|that|those)\b/i;

function tidy(bullet: string): string {
  return bullet
    .replace(/^They show Not in yet/, "Shows Not in yet")
    .replace(/^It shows Not in yet/, "Shows Not in yet")
    .replace(/^They read Not in yet/, "Reads Not in yet")
    .replace(/until its payout file arrives$/, "until the payout file arrives")
    .replace(/^It is worked out as/, "worked out as")
    .replace(/^Its column/, "its column")
    .replace(/^The amount/, "the amount")
    .replace(/^Shows /, "shows ");
}

/** "APP: rest" or "APP rest": the app and the rest, or null. */
function appOf(bullet: string): { app: string; rest: string } | null {
  const match = new RegExp("^(" + NAMES + ")(?::\\s|\\s)(.+)$").exec(bullet);
  return match ? { app: match[1] ?? "", rest: match[2] ?? "" } : null;
}

/** "Zomato: daily reports to 12 Dec" + "Swiggy: daily reports to 1 Dec" -> one bullet. */
function joinApps(bullets: string[]): string[] {
  const out: string[] = [];
  for (let index = 0; index < bullets.length; index++) {
    const here = bullets[index] ?? "";
    const next = bullets[index + 1];
    const a = appOf(here);
    const b = next === undefined ? null : appOf(next);
    if (a && b && a.app !== b.app) {
      const key = (rest: string) => rest.replace(/\d{1,2} [A-Z][a-z]{2}(?: \d{4})?/g, "#");
      if (key(a.rest) === key(b.rest) && !/^no |^left out/.test(a.rest)) {
        out.push(a.app + " " + a.rest + " · " + b.app + " " + b.rest);
        index++;
        continue;
      }
    }
    out.push(here);
  }
  // Accounting: an app's payout-file lines ("its first payout file starts on ...", "its figures
  // read ...", "the amount ... is under each one") are one fact about that app.
  const grouped: string[] = [];
  for (const bullet of out) {
    const prev = grouped[grouped.length - 1] ?? "";
    const app = /^(Zomato|Swiggy): /.exec(bullet)?.[1];
    const sameApp =
      app !== undefined &&
      prev.startsWith(app + ": ") &&
      /payout file starts on|figures read/.test(prev);
    const amount = /^the amount .* is under each one$/.test(bullet) && /figures read/.test(prev);
    if (sameApp || amount) {
      grouped[grouped.length - 1] = prev + "; " + bullet.replace(/^(Zomato|Swiggy): /, "");
      continue;
    }
    grouped.push(bullet);
  }
  // "Money: Zomato's later days are estimated" belongs to the money line before it.
  const money = grouped.findIndex((bullet) =>
    /^Money: (Zomato|Swiggy)'s later days are estimated$/.test(bullet),
  );
  if (money > 0 && (grouped[money - 1] ?? "").startsWith("Money: ")) {
    grouped[money - 1] = grouped[money - 1] + "; " + (grouped[money] ?? "").replace(/^Money: /, "");
    grouped.splice(money, 1);
  }
  // The cards covering all the chosen dates goes with the "Changes compare" bullet before it.
  const cards = grouped.indexOf("Cards cover all chosen dates");
  if (cards > 0 && (grouped[cards - 1] ?? "").startsWith("Changes compare")) {
    grouped[cards - 1] = grouped[cards - 1] + "; cards cover all chosen dates";
    grouped.splice(cards, 1);
  }
  return grouped;
}

/** Each fact once: drops repeats, joins continuations, merges the two apps' matching lines. */
export function compactBullets(bullets: readonly string[]): string[] {
  // Days an app's figures stop on, from the bullets that say so.
  const stopped = new Map<string, string>();
  for (const bullet of bullets) {
    const own = new RegExp(
      "^(" + NAMES + ")(?:'s)? (?:figures stop on|it has no data after) (.+)$",
    ).exec(bullet);
    if (own) stopped.set(own[1] ?? "", own[2] ?? "");
    const other = new RegExp(
      "^(" + NAMES + ") (?:in|left out of) the changes: .*?; figures stop on (.+)$",
    ).exec(bullet);
    if (other) stopped.set(other[1] ?? "", other[2] ?? "");
  }
  const kept: string[] = [];
  for (const raw of bullets) {
    const nothing = new RegExp("^(" + NAMES + ")(?:: nothing after| left out$)").exec(raw);
    if (nothing && stopped.has(nothing[1] ?? "")) {
      const day = /nothing after (.+) yet$/.exec(raw)?.[1];
      // "nothing after D yet" repeats "figures stop on D"; "APP left out" is said by the changes bullet.
      if (raw.endsWith("left out") || day === stopped.get(nothing[1] ?? "")) continue;
    }
    const bullet = tidy(raw);
    if (CONTINUES.test(raw) && kept.length) {
      kept[kept.length - 1] = kept[kept.length - 1] + "; " + bullet;
      continue;
    }
    if (!kept.includes(bullet)) kept.push(bullet);
  }
  const merged = joinApps(kept);
  const out: string[] = [];
  for (let index = 0; index < merged.length; index++) {
    const here = merged[index] ?? "";
    const next = merged[index + 1];
    const a = /^No (Zomato|Swiggy) payout files for (.+) \(left out\)$/.exec(here);
    const b =
      next === undefined
        ? null
        : /^No (Zomato|Swiggy) payout files for (.+) \(left out\)$/.exec(next);
    if (a && b && a[1] !== b[1]) {
      out.push("No payout files: " + a[1] + " " + a[2] + " · " + b[1] + " " + b[2] + " (left out)");
      index++;
      continue;
    }
    out.push(here);
  }
  // "Later days are estimated" belongs to the payouts line before it.
  const later = out.indexOf("Later days are estimated");
  if (later > 0 && /payouts actual to|actual to/.test(out[later - 1] ?? "")) {
    out[later - 1] = out[later - 1] + "; later days are estimated";
    out.splice(later, 1);
  }
  return out;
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
