import type { ReactNode } from "react";
import { useEffect, useState } from "react";

/** The phone layout's width: the same 700 px the stylesheet's phone rules stop at. */
const PHONE_MAX = 700;

function atMost(px: number): boolean {
  if (typeof window === "undefined") return false;
  if (typeof window.matchMedia === "function")
    return window.matchMedia(`(max-width: ${px}px)`).matches;
  return window.innerWidth <= px;
}

/** True when the window is `px` wide or narrower; follows the window when it is resized or turned. */
export function useMaxWidth(px: number): boolean {
  const [narrow, setNarrow] = useState(() => atMost(px));
  useEffect(() => {
    const update = () => setNarrow(atMost(px));
    update();
    if (typeof window.matchMedia === "function") {
      const media = window.matchMedia(`(max-width: ${px}px)`);
      media.addEventListener?.("change", update);
      return () => media.removeEventListener?.("change", update);
    }
    window.addEventListener("resize", update);
    return () => window.removeEventListener("resize", update);
  }, [px]);
  return narrow;
}

/** True on a phone (700 px or narrower). */
export function usePhone(): boolean {
  return useMaxWidth(PHONE_MAX);
}

export type LabelSource = "daily report" | "payout" | "daily report + payout";

const SOURCE_TAIL = /^(.*?)\s*\((daily report|payout|daily report \+ payout)\)$/;

/** "Sales (daily report)" -> the name "Sales" and the source "daily report". */
export function splitLabel(label: string): { name: string; source: LabelSource | null } {
  const match = SOURCE_TAIL.exec(label);
  if (!match) return { name: label, source: null };
  return { name: match[1] ?? label, source: (match[2] as LabelSource | undefined) ?? null };
}

/**
 * A figure's name. On a phone the name is short (no "(daily report)" or "(payout)"): the card says
 * where its figures come from once, in one line at the top (MgSource). Everywhere else the full
 * label is shown, exactly as before.
 */
export function MetricLabel({ label }: { label: string }): ReactNode {
  const phone = usePhone();
  return phone ? splitLabel(label).name : label;
}

/** The word a figure goes by inside the one-line source note. */
const NOUN: Record<string, string> = {
  "total orders": "orders",
  "ads charged": "ads",
  "platform charges": "charges",
  "complaint refunds": "refunds",
  "net payout": "payout",
  "payout %": "payout",
  "zomato ad spend": "ad spend",
  "cancelled payout & other": "payout",
};

function list(words: string[]): string {
  if (words.length <= 1) return words.join("");
  return `${words.slice(0, -1).join(", ")} and ${words[words.length - 1]}`;
}

/**
 * One grey line for a card of figures: which of them come from the daily reports and which from
 * the payout files. A name that does not say its source (Net Payout, Payout %) comes from the
 * payout files. Null when no label names a source (Topline).
 */
export function sourceLine(labels: readonly string[]): string | null {
  const daily: string[] = [];
  const payout: string[] = [];
  let tagged = false;
  for (const label of labels) {
    const { name, source } = splitLabel(label);
    if (source) tagged = true;
    const word = NOUN[name.toLowerCase()] ?? name.toLowerCase();
    if (source === "daily report" || source === "daily report + payout") daily.push(word);
    if (source !== "daily report") payout.push(word);
  }
  if (!tagged) return null;
  const once = (words: string[]) => [...new Set(words)];
  if (daily.length === 0) return "All figures are from the apps' payout files";
  if (payout.length === 0) return "All figures are from the apps' daily reports";
  const first = list(once(daily));
  return `${first.charAt(0).toUpperCase()}${first.slice(1)} from daily reports · ${list(once(payout))} from payout files`;
}

/** The card's one source line. Phone only: elsewhere every label names its own source. */
export function MgSource({ labels }: { labels: readonly string[] }): ReactNode {
  const phone = usePhone();
  const text = phone ? sourceLine(labels) : null;
  return text ? (
    <p className="mg-src" data-testid="mg-source">
      {text}
    </p>
  ) : null;
}

/**
 * A payout note on a phone keeps "missing 2 – 12 Dec" on one line: the dates stay together and
 * the note breaks before them instead. Anywhere else the text is returned as it came.
 */
export function keepGapTogether(text: string): ReactNode {
  const parts = text.split(/(missing [^·]+?)(?= · |$)/);
  if (parts.length === 1) return text;
  return parts.map((part, index) =>
    index % 2 === 1 ? (
      <span key={index} className="nw">
        {part}
      </span>
    ) : (
      part
    ),
  );
}
