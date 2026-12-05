// @vitest-environment jsdom
import { readFileSync } from "node:fs";
import { act } from "react";
import type { Root } from "react-dom/client";
import { createRoot } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("@lingui/react/macro", () => ({
  useLingui: () => ({
    t: (parts: TemplateStringsArray) => parts.join(""),
  }),
}));

import { BrandLockup, BrandMark } from "./brand";

let root: Root | null = null;
afterEach(() => {
  act(() => root?.unmount());
  root = null;
  document.body.replaceChildren();
});
function render(node: React.ReactNode) {
  const host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  act(() => root?.render(node));
  return host;
}

const pub = (name: string) => readFileSync(`apps/web/public/${name}`);
const pngSize = (name: string) => {
  const data = pub(name);
  return [data.readUInt32BE(16), data.readUInt32BE(20)];
};

describe("Ecomnomics brand mark", () => {
  it("is a decorative image of the traced SVG, with the wordmark beside it", () => {
    const host = render(<BrandLockup />);
    const mark = host.querySelector("[data-testid='brand-mark']");
    expect(mark?.getAttribute("src")).toBe("/brand/ecomnomics-logo.svg");
    expect(mark?.getAttribute("aria-hidden")).toBe("true");
    expect(host.querySelector(".owner-wordmark")?.textContent).toBe("Ecomnomics");
  });

  it("keeps the logo's proportions", () => {
    const host = render(<BrandMark size={179} />);
    const mark = host.querySelector("img");
    expect(mark?.getAttribute("width")).toBe("179");
    expect(mark?.getAttribute("height")).toBe("161");
  });

  it("the SVG is one orange path, with no raster inside", () => {
    const svg = pub("brand/ecomnomics-logo.svg").toString("utf8");
    expect(svg).toContain('viewBox="0 0 179 161"');
    expect(svg).toContain('fill="#f18b21"');
    expect(svg).not.toContain("<image");
    expect(svg.match(/<path/g)).toHaveLength(1);
  });

  it("is in the brand spots only: the orange is not a theme token and the mark is not used in data blocks", () => {
    const tokens = readFileSync("packages/ui-tokens/src/index.ts", "utf8");
    expect(tokens.toLowerCase()).not.toContain("f18b21");
    for (const file of [
      "blocks/kpi-grid.tsx",
      "blocks/number-card.tsx",
      "blocks/chart.tsx",
      "blocks/week-table.tsx",
      "blocks/platform-compare.tsx",
      "sales/sales-screen.tsx",
    ]) {
      expect(readFileSync(`apps/web/src/owner/${file}`, "utf8"), file).not.toContain("BrandMark");
    }
  });

  it("the favicon set and the manifest icons are the new mark at the right sizes", () => {
    expect(pngSize("favicon-32x32.png")).toEqual([32, 32]);
    expect(pngSize("apple-touch-icon.png")).toEqual([180, 180]);
    expect(pngSize("icon-192.png")).toEqual([192, 192]);
    expect(pngSize("icon-512.png")).toEqual([512, 512]);
    expect(pub("favicon.svg").toString("utf8")).toContain("#f18b21");
    expect(readFileSync("apps/web/index.html", "utf8")).toContain('href="/favicon.svg"');
  });
});
