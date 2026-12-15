import { expect, test } from "@playwright/test";

// A card title is never smaller than 12 px and never cut or ended with an ellipsis. It wraps to at most
// two lines from 401 to 1000 px and to at most three lines at 400 px and under, and the figures in a row
// stay level whichever titles wrap. Made-up titles in the real card markup.
const TITLES = [
  "Total Deductions (payout)",
  "Orders",
  "Avg Sale per Order (daily report)",
  "Discounts per ₹100 of order value",
  "Packaging % of Item Total (payout)",
  "Sales",
];

for (const width of [320, 340, 390, 400, 401, 701, 768, 900, 1000]) {
  test(`card titles are at least 12px, wrap, are never cut, and figures stay level at ${width}px`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 900 });
    await page.goto("/owner-blocks");
    await expect(page.getByTestId("kpi-grid")).toBeVisible();

    const result = await page.evaluate((titles) => {
      const host = document.createElement("div");
      host.className = "owner-dash";
      document.body.prepend(host);
      const card = (title: string) =>
        '<div class="card"><div class="t">' +
        title +
        '</div><div class="v">₹1,23,456</div>' +
        '<div class="ch">+2.1% vs prev</div><button class="i" type="button">i</button></div>';
      host.innerHTML = ["g2", "g3", "g4", "g6"]
        .map(
          (cls, index) =>
            '<div class="grid ' +
            cls +
            '">' +
            titles
              .slice(index % 2)
              .concat(titles)
              .slice(0, cls === "g2" ? 2 : cls === "g3" ? 3 : 6)
              .map(card)
              .join("") +
            "</div>",
        )
        .join("");
      // Line counts depend on the font. Where Figtree is not installed (a bare CI machine) a wider
      // fallback font may need an extra line, so cut text and line counts are only asserted with Figtree.
      const measure = (family: string) => {
        const context = document.createElement("canvas").getContext("2d");
        if (!context) return 0;
        context.font = "600 40px " + family;
        return context.measureText("Total Deductions (payout) mmmm").width;
      };
      const figtree = measure("Figtree, monospace") !== measure("monospace");
      const maxLines = window.innerWidth <= 400 ? 3 : 2;
      const cut: string[] = [];
      const small: string[] = [];
      for (const t of host.querySelectorAll<HTMLElement>(".card .t")) {
        const style = getComputedStyle(t);
        if (Number.parseFloat(style.fontSize) < 12)
          small.push((t.textContent ?? "") + " " + style.fontSize);
        // Lines of the title's own text (the reserved height is not a line count).
        const range = document.createRange();
        const tops: number[] = [];
        for (const node of t.childNodes) {
          if (node.nodeType !== 3 || !(node.textContent ?? "").trim()) continue;
          range.selectNodeContents(node);
          for (const rect of range.getClientRects()) {
            if (rect.width > 0 && !tops.some((top) => Math.abs(top - rect.top) < 4))
              tops.push(rect.top);
          }
        }
        const clipped = t.scrollHeight > t.clientHeight + 1;
        if (style.textOverflow === "ellipsis" || (figtree && (clipped || tops.length > maxLines))) {
          cut.push((t.textContent ?? "") + " lines" + tops.length);
        }
      }
      const misaligned: string[] = [];
      for (const grid of host.children) {
        const rows = new Map<number, number[]>();
        for (const c of grid.children) {
          const top = Math.round(c.getBoundingClientRect().top);
          const v = c.querySelector(".v")?.getBoundingClientRect().top ?? 0;
          rows.set(top, [...(rows.get(top) ?? []), Math.round(v)]);
        }
        for (const tops of rows.values()) {
          if (Math.max(...tops) - Math.min(...tops) > 1) misaligned.push(tops.join(","));
        }
      }
      return { cut, small, misaligned };
    }, TITLES);

    expect(result.cut).toEqual([]);
    expect(result.small).toEqual([]);
    expect(result.misaligned).toEqual([]);
  });
}
