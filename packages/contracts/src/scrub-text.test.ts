import { describe, expect, it } from "vitest";
import { FetchRunRequestSchema } from "./restaurant-agent.js";
import { scrubFetchRun, scrubPlainText, scrubRunId } from "./scrub-text.js";

// Made-up values are built from pieces so no real-looking number or reference sits in the source.
const d = (...parts: string[]) => parts.join("");
const UTR = d("UT", "R");

describe("scrubPlainText", () => {
  it("masks ids of 6 to 10 digits and longer", () => {
    for (const id of [
      "123456",
      "1234567",
      "98765432",
      "123456789",
      "1234567890",
      d("98765432", "101234"),
    ]) {
      expect(scrubPlainText(`restaurant ${id} failed`)).not.toContain(id);
    }
  });

  it("masks phones, with and without spaces or dashes", () => {
    for (const phone of [
      d("98765", "01234"),
      d("+91 98765", "01234"),
      "98765 43210",
      "+91-98765-43210",
      "080 2345 6789",
    ]) {
      expect(scrubPlainText(`call ${phone} now`)).toBe("call [phone] now");
    }
  });

  it("masks emails", () => {
    expect(scrubPlainText("mail a.b@example.com now")).toBe("mail [email] now");
    expect(scrubPlainText("owner+x@example.com")).toBe("[email]");
  });

  it("masks tokens, keys, uuids and links", () => {
    const dirty = [
      "Bearer abc123def456",
      "token: zz9top",
      "otp=482913",
      "eyJhbGciOi.eyJzdWIiOi.SflKxwRJSM",
      "key sk-live-abcdef1234567890abcd",
      d("id 550e8400-e29b-41d4-a716-4466", "55440000"),
      "cuid clx9k2m3p0000abcd1234efgh",
      "https://x.test/a?token=zz",
    ].join(" | ");
    const out = scrubPlainText(dirty);
    for (const bad of [
      "abc123def456",
      "zz9top",
      "482913",
      "SflKxwRJSM",
      "abcdef1234567890abcd",
      "550e8400",
      "clx9k2m3p0000abcd1234efgh",
      "x.test",
      "token=zz",
    ]) {
      expect(out).not.toContain(bad);
    }
  });

  it("masks UTRs and bank references", () => {
    for (const [text, bad] of [
      [`${UTR}: ${d("SBIN", "12345678901")} failed`, d("SBIN", "12345678901")],
      [`${UTR} ${d("123456", "789012")} failed`, d("123456", "789012")],
      ["payment ref AXIS00123456 failed", "AXIS00123456"],
      [`account no ${d("000123", "456789")} x`, d("000123", "456789")],
      [`RRN ${d("41234", "5678901")}`, d("41234", "5678901")],
    ] as const) {
      expect(scrubPlainText(text)).not.toContain(bad);
    }
  });

  it("keeps plain words, dates, clock times and short numbers", () => {
    for (const text of [
      "Zomato took too long to make the file",
      "the saved Zomato login has expired and needs a fresh email code from you",
      "window 2026-12-02..2026-12-09 at 5:30 AM took 14.5 s after 3 attempts",
      "outlet 7002 transaction failed",
    ]) {
      expect(scrubPlainText(text)).toBe(text);
    }
  });
});

describe("scrubFetchRun", () => {
  const record = FetchRunRequestSchema.parse({
    schemaVersion: 1,
    runId: "nightly-20261209-0550-abc123",
    kind: "nightly",
    machine: "server",
    startedAt: "2026-12-09T00:20:01Z",
    endedAt: "2026-12-09T00:21:37Z",
    status: "failed",
    error: "crashed for owner@example.com on restaurant 1234567",
    steps: [
      {
        outletId: "outlet-a",
        platform: "zomato",
        dataType: "payout",
        periodStart: "2026-12-02",
        periodEnd: "2026-12-09",
        method: "click",
        status: "failed",
        error: `page said call 98765 43210, ${UTR}: ${d("SBIN", "12345678901")}, ${d("token=", "abc123", "xyz789")}`,
      },
      { platform: "swiggy", dataType: "daily", method: "none", status: "skipped" },
    ],
  });

  it("scrubs every free-text field and keeps the keys, days and numbers", () => {
    const out = scrubFetchRun(record);
    expect(JSON.stringify(out)).not.toMatch(/owner@example|1234567|98765|SBIN|abc123xyz789/);
    expect(out.runId).toBe(record.runId);
    expect(out.steps[0]?.outletId).toBe("outlet-a");
    expect(out.steps[0]?.periodStart).toBe("2026-12-02");
    expect(out.steps[0]?.attempts).toBe(1);
    expect(out.steps[1]?.error).toBeUndefined();
    expect(out.error).toBe("crashed for [email] on restaurant [id]");
  });
});

describe("scrubRunId", () => {
  it("keeps the job's own run-id shape", () => {
    for (const keep of [
      "nightly-20261209-0550-abc123",
      "nightly-20261209-0550-abc123-dry",
      "retry-20261209-0820-abc123",
      "nightly-20261209-0550-123456-manual",
    ]) {
      expect(scrubRunId(keep)).toBe(keep);
    }
  });

  it("scrubs emails, phones and ids that are not part of the run-id shape", () => {
    expect(scrubRunId("owner@example.com")).toBe("[email]");
    expect(scrubRunId("nightly-20261209-0550-abc123-owner@example.com")).not.toContain("@");
    expect(scrubRunId("nightly-20261209-0550-abc123-owner@example.com")).toMatch(
      /^nightly-20261209-0550-abc123/,
    );
    expect(scrubRunId("run 1234567")).not.toContain("1234567");
  });

  it("never turns a plain id into one shared placeholder (that would merge different runs)", () => {
    for (const id of [
      ["nightly", "765199", "179685", "1012575"].join("-"),
      "nightly-20261209-0550-abc123",
      "ops-gap",
      "run_1",
    ]) {
      expect(scrubRunId(id)).toBe(id);
    }
  });

  it("is applied to the record's runId before storing", () => {
    const record = FetchRunRequestSchema.parse({
      schemaVersion: 1,
      runId: "nightly-20261209-0550-abc123",
      kind: "nightly",
      startedAt: "2026-12-09T00:20:01Z",
      status: "done",
    });
    expect(scrubFetchRun(record).runId).toBe("nightly-20261209-0550-abc123");
    expect(scrubFetchRun({ ...record, runId: "owner@example.com" }).runId).toBe("[email]");
  });
});
