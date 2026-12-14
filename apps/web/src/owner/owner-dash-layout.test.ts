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

it("card titles up to 1000 px wrap in two lines, never clamp to an ellipsis, and keep the figures level", () => {
  const block = css.slice(css.indexOf("/* Card titles up to 1000 px"));
  expect(block).toContain("@media (max-width: 1000px)");
  // Two reserved lines in every card, so the figures in a row start at the same height.
  expect(block).toMatch(/height: 2\.7em;/);
  expect(block).toContain("-webkit-line-clamp: unset");
  expect(block).toMatch(/font-size: clamp\(9\.5px, 8\.7cqw, 13px\)/);
  // The info button only pushes the first line away.
  expect(block).toMatch(/\.t::before \{[^}]*float: right/);
  // A card that carries the "estimate" tag gets a third line only where it cannot fit on line two.
  expect(block).toMatch(
    /@container \(max-width: 165px\)[\s\S]*:has\(\.tl-est\)[\s\S]*height: 4\.05em/,
  );
});

it("the two custom date boxes share the panel width and never run past it", () => {
  const block = css.slice(css.indexOf(".owner-dash .filter-custom {"));
  expect(block.slice(0, 200)).toContain("grid-template-columns: minmax(0, 1fr) minmax(0, 1fr)");
  const input = css.slice(css.indexOf(".owner-dash .filter-custom input {"));
  expect(input.slice(0, 160)).toMatch(/min-width: 0;\s*width: 100%/);
});
