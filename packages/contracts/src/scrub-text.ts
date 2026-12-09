import type { FetchRunRequest } from "./restaurant-agent.js";

/**
 * Server-side scrub for the plain-words text a fetch job posts to POST /agent/v1/fetch-runs. The job already scrubs it; this runs
 * again before anything is stored, so a job that is old, wrong or hand-made cannot put an id, phone, email, token or bank
 * reference on the Runs page. Dates (2026-12-09) and clock times (5:30) are kept.
 */
const ISO_DATE = /\d{4}-\d{2}-\d{2}/g;
const PLACEHOLDER_BASE = 0xe000;
const PLACEHOLDER = /[\ue000-\uf8ff]/g;

const FIRST: Array<[RegExp, string]> = [
  [/https?:\/\/\S+/gi, "[link]"],
  [/\beyJ[\w-]{5,}\.[\w-]{5,}\.[\w-]{5,}/g, "[token]"],
  [/\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/gi, "[id]"],
  [
    /\b(utr|rrn|txn|transaction|reference|ref|payment|order|invoice|account|acct|a\/c)(\s*(?:id|no\.?|number|num))?(\s*[:#=]?\s*)(?=[A-Za-z0-9-]*\d)[A-Za-z0-9-]{5,}/gi,
    "$1$2$3[ref]",
  ],
  [
    /(?<![\w-])(?=[A-Za-z0-9_-]*\d)(?=[A-Za-z0-9_-]*[A-Za-z])[A-Za-z0-9_-]{16,}(?![\w-])/g,
    "[token]",
  ],
  [/(?<![\w.])[A-Fa-f0-9]{24,}(?![\w.])/g, "[token]"],
  [/(?<!\d)(?:\+?91[\s-]?)?[6-9]\d{9}(?!\d)/g, "[phone]"],
  [/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g, "[email]"],
  [/\bbearer\s+[\w.~+/=-]+/gi, "bearer=[redacted]"],
  [/\b[A-Z]{5}\d{4}[A-Z]\b/g, "[pan]"],
  [/\b\d{2}[A-Z]{5}\d{4}[A-Z][A-Z\d]Z[A-Z\d]\b/g, "[gstin]"],
];
// A secret word counts with ':' or '=', or when the next word has a digit in it. Plain words ("a fresh email code from you") stay.
const KEYWORD =
  /\b(otp|code|password|passwd|pwd|pin|token|secret|cookie|authorization)\b(?:["']?\s*[:=]\s*["']?|\s+(?=[^\s,;"']*\d))[^\s,;"']+/gi;
const SPACED_NUMBER = /(?<![\w.])\+?\(?\d[\d\s().-]{6,}\d(?![\w])/g;
const DIGITS_6_PLUS = /(?<!\d)\d{6,}(?!\d)/g;

/** Plain words with ids of 6+ digits, phones, emails, tokens, UUIDs, bank references (UTR) and links masked. */
export function scrubPlainText(text: string): string {
  const kept: string[] = [];
  let out = text.replace(ISO_DATE, (day) => {
    kept.push(day);
    return String.fromCharCode(PLACEHOLDER_BASE + kept.length - 1);
  });
  for (const [pattern, replacement] of FIRST) out = out.replace(pattern, replacement);
  out = out.replace(KEYWORD, (_all, word: string) => `${word.toLowerCase()}=[redacted]`);
  out = out.replace(SPACED_NUMBER, (m) => (m.replace(/\D/g, "").length >= 8 ? "[phone]" : m));
  out = out.replace(DIGITS_6_PLUS, "[id]");
  return out.replace(PLACEHOLDER, (ch) => kept[ch.charCodeAt(0) - PLACEHOLDER_BASE] ?? "");
}

// The job's own run ids look like nightly-20261209-0550-abc123 (optionally -dry and a tag). They are the key that joins the start and
// end posts of one run, so the shape is kept; the strict scrub would call it a token. Anything else in the value is scrubbed.
const RUN_ID = /(?:nightly|retry)-[0-9]{8}-[0-9]{4}-[0-9a-f]{6}(?:-dry)?/g;

/** Run id as it may be stored: the job's own run-id shape stays; emails, phones, ids, tokens and links in the rest are masked. */
export function scrubRunId(text: string): string {
  let out = "";
  let pos = 0;
  for (const m of text.matchAll(RUN_ID)) {
    const at = m.index ?? 0;
    out += scrubPlainText(text.slice(pos, at)) + m[0];
    pos = at + m[0].length;
  }
  return out + scrubPlainText(text.slice(pos));
}

function scrubNullable(text: string | null | undefined): string | null | undefined {
  return typeof text === "string" ? scrubPlainText(text).slice(0, 300) : text;
}

/**
 * The record as it may be stored: every free-text field is scrubbed, and so is runId (keeping the job's own run-id shape).
 * outletId is a key that is checked against the restaurant, so it is left alone.
 */
export function scrubFetchRun(input: FetchRunRequest): FetchRunRequest {
  return {
    ...input,
    runId: scrubRunId(input.runId),
    kind: scrubPlainText(input.kind),
    machine: input.machine == null ? input.machine : scrubPlainText(input.machine),
    error: scrubNullable(input.error),
    steps: input.steps.map((step) => ({
      ...step,
      platform: scrubPlainText(step.platform),
      dataType: scrubPlainText(step.dataType),
      error: scrubNullable(step.error),
    })),
  };
}
