// @vitest-environment jsdom
import type { ReactNode } from "react";
import { act } from "react";
import type { Root } from "react-dom/client";
import { createRoot } from "react-dom/client";
import { afterEach, expect, it } from "vitest";
import { OwnerPageHeader } from "./page-header";

let root: Root | null = null;

function render(node: ReactNode) {
  const host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  act(() => {
    root?.render(node);
  });
  return host;
}

afterEach(() => {
  act(() => root?.unmount());
  root = null;
  document.body.replaceChildren();
});

it("renders the page title and a subtitle that never includes outlet scope", () => {
  const host = render(
    <OwnerPageHeader title="Overview">
      <button type="button">All outlets (1)</button>
    </OwnerPageHeader>,
  );
  expect(host.querySelector("h1")?.textContent).toBe("Overview");
  expect(host.querySelector("[data-testid=page-subtitle]")?.textContent).toBe(
    "Business performance overview",
  );
  expect(host.querySelector("[data-testid=page-subtitle]")?.textContent).not.toMatch(
    /Salt Lake|outlet/i,
  );
  expect(host.querySelector(".hd-tools")?.textContent).toContain("All outlets (1)");
});
