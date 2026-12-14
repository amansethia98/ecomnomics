import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, it } from "vitest";

const css = readFileSync(join(dirname(fileURLToPath(import.meta.url)), "owner-dash.css"), "utf8");
const tablet = css.slice(css.indexOf("@media (min-width: 701px) and (max-width: 1000px)"));

it("tablet tier holds at most four cards per row", () => {
  expect(tablet).toContain("minmax(max(150px, calc(25% - 16px)), 1fr)");
});

it("tablet tier shrinks a figure with its card, so it is never cut", () => {
  expect(tablet).toContain("container-type: inline-size");
  expect(tablet).toMatch(/\.g4 \.card \.v \{\s*font-size: min\(26px, 15cqw\)/);
  expect(tablet).toMatch(/\.g6 \.card \.v \{\s*font-size: min\(22px, 15cqw\)/);
});

it("the estimate line wraps instead of being cut", () => {
  const rule = css.slice(css.indexOf(".owner-dash .card .ch.est-line"));
  expect(rule.slice(0, 300)).toContain("white-space: normal");
  expect(rule.slice(0, 300)).not.toContain("text-overflow: ellipsis");
});
