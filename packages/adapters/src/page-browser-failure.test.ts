import type { AdapterContext, ComputerRef, PageBrowserCommand } from "@rakazo/adapter-kit";
import * as Logging from "@rakazo/logging";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  COMPUTER_SCREEN_UNAVAILABLE,
  PAGE_BROWSER_INTERRUPTED,
  PAGE_BROWSER_TIMED_OUT,
} from "./computer-screens.js";
import { logPageBrowserFailure, pageBrowserFailureKind } from "./page-browser-failure.js";

const computer: ComputerRef = { id: "c", botId: "b", kind: "docker", providerRef: "c" };
const request: PageBrowserCommand = { command: "snapshot" };
const context: AdapterContext = {
  operationId: "1",
  traceId: "1",
  spaceId: "w",
  userId: "u",
  botId: "bot-a",
  runId: "run-1",
  signal: new AbortController().signal,
};

describe("page browser failure kind", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  const cases: {
    kind: string;
    result: { error?: unknown; dialog?: unknown; fallback?: unknown; uncertain?: unknown };
  }[] = [
    {
      kind: "timeout",
      result: { error: `${PAGE_BROWSER_TIMED_OUT}; quoted "Pay Alice" on the page` },
    },
    {
      kind: "interrupted",
      result: { error: `${PAGE_BROWSER_INTERRUPTED}. Inspect the screen before continuing.` },
    },
    { kind: "screen_busy", result: { error: COMPUTER_SCREEN_UNAVAILABLE } },
    {
      kind: "screen_busy",
      result: { error: "This Team Computer cannot allocate another screen." },
    },
    {
      kind: "screen_busy",
      result: { error: "All 8 Team Computer screens are in use (SANDBOX_TEAM_SCREEN_LIMIT)" },
    },
    { kind: "dialog", result: { dialog: 'An alert said "Pay Alice"' } },
    { kind: "dialog", result: { error: 'The page showed an alert: "Pay Alice"' } },
    {
      kind: "reread_failed",
      result: {
        error: "The page opened tabs that were closed, and this tab could not be read again",
      },
    },
    {
      kind: "page_error",
      result: { error: 'Lost CDP after "Pay Alice"', fallback: "computer_act" },
    },
    {
      kind: "uncertain",
      result: { error: 'Card field "Pay Alice" may not have cleared', uncertain: true },
    },
    { kind: "refused", result: { error: 'Element "Pay Alice" not found' } },
  ];

  it("classifies each known failure as a short kind, never the page's words", () => {
    for (const { kind, result } of cases) {
      expect(pageBrowserFailureKind(result), JSON.stringify(result)).toBe(kind);
    }
  });

  it("logs only the kind, never the page's words", () => {
    const info = vi.fn();
    vi.spyOn(Logging, "getLogger").mockReturnValue({ info } as never);
    for (const { result } of cases) {
      logPageBrowserFailure(computer, request, context, result);
    }
    const logged = info.mock.calls.filter(([event]) => event === "computer.page_browser_failed");
    expect(logged.map(([, fields]) => fields["browser.failure"])).toEqual(cases.map((c) => c.kind));
    expect(JSON.stringify(logged)).not.toContain("Alice");
    for (const [, fields] of logged) {
      expect(JSON.stringify(fields)).not.toMatch(/Pay Alice|quoted|alert said/i);
      expect(fields).toEqual(
        expect.objectContaining({
          "sandbox.id": "c",
          provider: "docker",
          "run.id": "run-1",
          "bot.id": "bot-a",
          "browser.command": "snapshot",
        }),
      );
    }
  });
});
