import { expect, test } from "@playwright/test";

// A KPI figure or an "Estimated ≈ ₹X" line is never cut, and from 701 to 1000 px a row holds at most
// 4 cards. Made-up cards in the real card markup and the real stylesheet, on the dev test page.
for (const width of [320, 390, 701, 768, 900, 1000, 1280]) {
  test(`KPI figures and estimate lines are never cut at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    await page.goto("/owner-blocks");
    await expect(page.getByTestId("kpi-grid")).toBeVisible();

    const result = await page.evaluate(() => {
      const host = document.createElement("div");
      host.className = "owner-dash";
      document.body.prepend(host);
      const card = (label: string) =>
        '<div class="card"><div class="lbl">' +
        label +
        '</div><div class="v">₹13,07,908</div>' +
        '<div class="ch est-line" data-estimate="line"><span class="est-text">Estimated ≈ ₹5,52,138</span></div></div>';
      const wrap = document.createElement("div");
      wrap.id = "kpi-fit-fixture";
      wrap.innerHTML = [
        ["g3", 3],
        ["g4", 4],
        ["g5", 5],
        ["g6", 6],
      ]
        .map(
          ([cls, n]) =>
            '<div class="' +
            cls +
            '">' +
            Array.from({ length: Number(n) }, (_, i) => card("Card " + i)).join("") +
            "</div>",
        )
        .join("");
      host.prepend(wrap);

      const cut: string[] = [];
      for (const el of wrap.querySelectorAll<HTMLElement>(".card .v, .est-line")) {
        const box = el.closest<HTMLElement>(".card")?.getBoundingClientRect();
        const style = getComputedStyle(el);
        const clipped = style.overflow !== "visible" && el.scrollWidth > el.clientWidth + 1;
        const past = box ? el.scrollWidth > box.width : false;
        const ellipsis = style.textOverflow === "ellipsis" && style.overflow !== "visible";
        if (clipped || past || ellipsis) cut.push(el.className + ": " + el.textContent);
      }
      let mostPerRow = 0;
      for (const grid of wrap.children) {
        const tops = [...grid.children].map((c) => Math.round(c.getBoundingClientRect().top));
        mostPerRow = Math.max(
          mostPerRow,
          tops.filter((t) => Math.abs(t - (tops[0] ?? 0)) < 3).length,
        );
      }
      return { cut, mostPerRow };
    });

    expect(result.cut).toEqual([]);
    if (width > 700 && width <= 1000) expect(result.mostPerRow).toBeLessThanOrEqual(4);
  });
}
