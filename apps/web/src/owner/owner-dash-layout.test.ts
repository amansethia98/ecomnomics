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

it("card titles up to 1000 px are never below 12 px, never clamp to an ellipsis, and keep the figures level", () => {
  const block = css.slice(css.indexOf("/* Card titles up to 1000 px"));
  expect(block).toContain("@media (max-width: 1000px)");
  expect(block).toContain("-webkit-line-clamp: unset");
  // Never smaller than 12 px, and no shrink rule.
  expect(block).toMatch(/font-size: 12px;/);
  expect(block).not.toMatch(/font-size: clamp/);
  expect(block).not.toMatch(/cqw/);
  // Two reserved lines in every card from 401 px, so the figures in a row start at the same height.
  expect(block).toMatch(/height: 2\.7em;/);
  // At 400 px and under a title may take three lines; every card reserves three, so figures stay level.
  expect(block).toMatch(/@media \(max-width: 400px\)[\s\S]*height: 4\.05em;/);
  // The info button only pushes the first line away.
  expect(block).toMatch(/\.t::before \{[^}]*float: right/);
});

it("the two custom date boxes share the panel width and never run past it", () => {
  const block = css.slice(css.indexOf(".owner-dash .filter-custom {"));
  expect(block.slice(0, 200)).toContain("grid-template-columns: minmax(0, 1fr) minmax(0, 1fr)");
  const input = css.slice(css.indexOf(".owner-dash .filter-custom input {"));
  expect(input.slice(0, 160)).toMatch(/min-width: 0;\s*width: 100%/);
});
