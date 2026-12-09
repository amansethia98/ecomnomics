import { execFileSync } from "node:child_process";
import { createHmac } from "node:crypto";
import { mkdtemp, readFile, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import type { LabelBook } from "./metric-label.js";
import { seedLabelBook } from "./metric-label-seed.js";
import { checkObservedIdentity } from "./metric-parse.js";
import { rollupMetrics } from "./metric-rollup.js";
import { checkMoney } from "./money-check.js";
import type { ParsedPayoutFile } from "./payout-parse.js";
import { parsePayoutWorkbook } from "./payout-parse.js";
import type { PayoutAdjustmentFact, PayoutCycleFact, PayoutOrderFact } from "./payout-read.js";
import { readPayoutWindow } from "./payout-read.js";
import { redactPayoutWorkbook } from "./payout-redact.js";

const ZOMATO_UTR = "TESTUTRAA000201";
const LATER_UTR = "TESTUTRAA000299";
const SWIGGY_UTR = "TESTUTRBB000101";
const CUSTOMER_ID = "772e82626b52819280a7878e9e250599c432b79a94e7d9d5504b6ea52b1332ad";
const PAN = "AABCT9000A";
const SALT = "fixture-salt";
const ZOMATO_NET = 922098;
const ZOMATO_PAID = 957098;
const SWIGGY_PAYOUT = 1054387;

const fixture = (name: string) => readFile(new URL(`../fixtures/payouts/${name}`, import.meta.url));

describe("payout workbooks", () => {
  it("parses the Zomato settlement file, including the prior-week adjustment", async () => {
    const parsed = await parsePayoutWorkbook(await fixture("zomato-900002.xlsx"), "zomato", SALT);
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    const payout = parsed.payout;
    expect(payout.cycleId).toBe("zomato:900002:2026-10-26:2026-11-02");
    expect(payout.observed).toMatchObject({
      restaurantId: "900002",
      name: "Test Kitchen",
      city: "Testcity",
    });
    expect(payout.orders).toHaveLength(33);
    expect(payout.orders.filter((order) => order.orderStatus === "DELIVERED")).toHaveLength(30);
    expect(payout.orders.filter((order) => order.orderStatus === "CANCELLED")).toHaveLength(2);
    expect(payout.orders.filter((order) => order.orderStatus === "REJECTED")).toHaveLength(1);
    expect(payout.settlementDate).toBe("2026-11-04");
    expect(payout.utrLast4).toBe("0201");
    const later = payout.orders.find((order) => order.settlementDate === "2026-11-11");
    expect(later).toMatchObject({ utrLast4: "0299", settlementStatus: "settled" });
    expect(payout.orders[0]?.customerHash).toBe(hash(CUSTOMER_ID));
    expect(payout.adjustments).toEqual([
      expect.objectContaining({
        type: "ADS",
        invoiceId: "80110201",
        periodFrom: "2026-10-26",
        periodTo: "2026-11-02",
        amountPaise: 240000,
      }),
      expect.objectContaining({
        type: "Previous week adjustment",
        invoiceId: "80110200",
        periodFrom: "2026-10-19",
        periodTo: "2026-10-26",
        amountPaise: 35000,
      }),
    ]);
    expect(payout.totals.orderCount).toBe(33);
    expect(payout.totals.platformNetPayoutPaise).toBe(ZOMATO_NET);
    expect(payout.totals.paidAmountPaise).toBe(ZOMATO_PAID);
    expect(payout.checks.every((check) => check.pass)).toBe(true);
    const text = JSON.stringify(payout);
    expect(text).not.toContain(ZOMATO_UTR);
    expect(text).not.toContain(LATER_UTR);
    expect(text).not.toContain(CUSTOMER_ID);
    expect(text).not.toContain(PAN);
  });

  it("parses the Swiggy annexure, keeping train and Toing on the summary payout", async () => {
    const parsed = await parsePayoutWorkbook(await fixture("swiggy-900001.xlsx"), "swiggy", SALT);
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    const payout = parsed.payout;
    expect(payout.cycleId).toBe("swiggy:900001:2026-10-25:2026-11-01");
    expect(payout.observed).toMatchObject({
      restaurantId: "900001",
      name: "Test Kitchen",
      city: "Testcity",
      area: "Testarea",
    });
    expect(payout.orders).toHaveLength(39);
    expect(payout.orders.filter((order) => order.category === "TRAIN_ORDER")).toHaveLength(1);
    expect(payout.orders.filter((order) => order.category === "Toing")).toHaveLength(7);
    expect(payout.orders.every((order) => order.settlementStatus === "settled")).toBe(true);
    expect(payout.orders.filter((order) => order.settlementDate === "2026-11-11")).toHaveLength(1);
    expect(payout.settlementDate).toBe("2026-11-03");
    expect(payout.utrLast4).toBe("0101");
    expect(payout.orders[0]).toMatchObject({
      mfrMarked: true,
      mfrAccurate: false,
      customerHash: null,
    });
    expect(payout.adjustments).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          type: "HyperBoost",
          amountPaise: 180000,
          invoiceId: "261104TK80100101",
        }),
        expect.objectContaining({ type: "Top Picks - Ads", amountPaise: 40000 }),
        expect.objectContaining({ type: "Ads Offers", amountPaise: 20000 }),
        expect.objectContaining({
          type: "Brandverse Social Media Marketing",
          amountPaise: 30000,
          periodFrom: "2026-10-25",
          periodTo: "2026-11-01",
        }),
        expect.objectContaining({
          type: "Previous week adjustment",
          amountPaise: 25000,
          periodFrom: "2026-10-18",
          periodTo: "2026-10-25",
        }),
      ]),
    );
    expect(payout.adjustments).toHaveLength(5);
    expect(payout.totals.orderCount).toBe(39);
    expect(payout.totals.platformNetPayoutPaise).toBe(SWIGGY_PAYOUT);
    expect(payout.totals.paidAmountPaise).toBe(SWIGGY_PAYOUT);
    expect(payout.checks.every((check) => check.pass)).toBe(true);
    expect(JSON.stringify(payout)).not.toContain(SWIGGY_UTR);
  });

  it("rejects a wrong outlet id and warns on a different name", async () => {
    const wrongSwiggy = await parsePayoutWorkbook(
      await fixture("swiggy-999001-wrong-outlet.xlsx"),
      "swiggy",
      SALT,
    );
    expect(wrongSwiggy.ok).toBe(true);
    if (!wrongSwiggy.ok) return;
    const rejectedSwiggy = checkObservedIdentity(
      wrongSwiggy.payout.observed,
      expected("swiggy", "900001"),
    );
    expect(rejectedSwiggy.reject).toBe("The file is for restaurant 999001, not 900001.");

    const wrongZomato = await parsePayoutWorkbook(
      await fixture("zomato-999002-wrong-outlet.xlsx"),
      "zomato",
      SALT,
    );
    expect(wrongZomato.ok).toBe(true);
    if (!wrongZomato.ok) return;
    const rejectedZomato = checkObservedIdentity(
      wrongZomato.payout.observed,
      expected("zomato", "900002"),
    );
    expect(rejectedZomato.reject).toBe("The file is for restaurant 999002, not 900002.");

    const named = await parsePayoutWorkbook(await fixture("zomato-900002.xlsx"), "zomato", SALT);
    expect(named.ok).toBe(true);
    if (!named.ok) return;
    const warned = checkObservedIdentity(
      named.payout.observed,
      expected("zomato", "900002", "Other Kitchen"),
    );
    expect(warned.reject).toBeNull();
    expect(warned.warnings).toContain("The file names Test Kitchen, not Other Kitchen.");
  });

  it("keeps a settled Swiggy cycle and omits customer hashes without a salt", async () => {
    const swiggy = await parsePayoutWorkbook(await fixture("swiggy-900001.xlsx"), "swiggy", null);
    expect(swiggy.ok).toBe(true);
    if (!swiggy.ok) return;
    expect(swiggy.payout.settlementStatus).toBe("settled");
    expect(swiggy.payout.settlementDate).toBe("2026-11-03");
    expect(swiggy.payout.utrLast4).toBe("0101");
    const unsalted = await parsePayoutWorkbook(await fixture("zomato-900002.xlsx"), "zomato", null);
    expect(unsalted.ok).toBe(true);
    if (!unsalted.ok) return;
    expect(unsalted.payout.warnings).toContain(
      "Customer hashes were not stored because CUSTOMER_HASH_SALT is not set.",
    );
    expect(unsalted.payout.orders.every((order) => order.customerHash == null)).toBe(true);
    const unread = readPayoutWindow({
      platform: "zomato",
      basis: "settlement_date",
      from: "2026-11-04",
      to: "2026-11-05",
      ...factsOf(unsalted.payout),
    });
    expect(unread.values.find((row) => row.key === "unique_customers")?.reason).toBe(
      "Distinct customers need the stored customer hash.",
    );
  });

  it("splits settlement and order dates, and counts a prior-week adjustment once", async () => {
    const zomato = await parsePayoutWorkbook(await fixture("zomato-900002.xlsx"), "zomato", SALT);
    expect(zomato.ok).toBe(true);
    if (!zomato.ok) return;
    const facts = factsOf(zomato.payout);
    const onSettlementDay = facts.orders.filter((order) => order.settlementDate === "2026-11-04");
    const settled = readPayoutWindow({
      platform: "zomato",
      basis: "settlement_date",
      from: "2026-11-04",
      to: "2026-11-05",
      ...facts,
    });
    const adjustmentTotal = facts.adjustments.reduce((total, row) => total + row.amountPaise, 0);
    expect(value(settled.values, "net_payout_paise")).toBe(
      onSettlementDay.reduce((total, order) => total + order.netPayoutPaise, 0) - adjustmentTotal,
    );
    expect(value(settled.values, "platform_net_payout_paise")).toBe(ZOMATO_NET);
    expect(value(settled.values, "paid_amount_paise")).toBe(ZOMATO_PAID);
    expect(value(settled.values, "unique_customers")).toBeGreaterThan(1);
    expect(settled.gap).toMatchObject({
      settledFromEarlierPaise: onSettlementDay.reduce(
        (total, order) => total + order.netPayoutPaise,
        0,
      ),
      notYetSettledPaise: 0,
      adjustmentsPaise: adjustmentTotal,
    });
    expect(settled.provisional).toBe(false);

    const ordered = readPayoutWindow({
      platform: "zomato",
      basis: "order_date",
      from: "2026-10-26",
      to: "2026-11-02",
      ...facts,
    });
    expect(value(ordered.values, "net_payout_paise")).toBe(
      facts.orders.reduce((total, order) => total + order.netPayoutPaise, 0),
    );
    expect(value(ordered.values, "ad_spend_paise")).toBe(240000);
    expect(value(ordered.values, "paid_amount_paise")).toBeNull();
    expect(ordered.values.find((row) => row.key === "paid_amount_paise")?.reason).toBe(
      "The platform's cycle total is a settlement figure.",
    );
    expect(ordered.gap).toMatchObject({ notYetSettledPaise: 0, adjustmentsPaise: 240000 });

    const prior = readPayoutWindow({
      platform: "zomato",
      basis: "order_date",
      from: "2026-10-19",
      to: "2026-10-26",
      ...facts,
    });
    expect(prior.gap.adjustmentsPaise).toBe(35000);
    expect(value(prior.values, "net_payout_paise")).toBe(0);

    const priorSettlement = readPayoutWindow({
      platform: "zomato",
      basis: "settlement_date",
      from: "2026-10-19",
      to: "2026-10-26",
      ...facts,
    });
    expect(priorSettlement.gap.adjustmentsPaise).toBe(0);

    const rollup = rollupMetrics(
      [],
      {
        platform: "zomato",
        from: "2026-11-04",
        to: "2026-11-05",
        today: "2026-12-01",
        basis: "settlement_date",
      },
      facts,
    );
    expect(rollup.gap?.adjustmentsPaise).toBe(adjustmentTotal);
    expect(rollup.values.find((row) => row.key === "delivered_orders")?.reason).toBe(
      "This figure is not part of the settlement-date payout.",
    );
    const swiggy = rollupMetrics(
      [],
      {
        platform: "swiggy",
        from: "2026-11-04",
        to: "2026-11-05",
        today: "2026-12-01",
        basis: "settlement_date",
      },
      facts,
    );
    expect(swiggy.values.find((row) => row.key === "unique_customers")?.reason).toBe(
      "Distinct customers are counted from Zomato payout orders.",
    );
  });

  it("redacts the full UTR, PAN, and customer id before the file is kept", async () => {
    const original = await fixture("zomato-900002.xlsx");
    const redacted = await redactPayoutWorkbook(original);
    const dir = await mkdtemp(join(tmpdir(), "payout-redact-"));
    const path = join(dir, "redacted.xlsx");
    await writeFile(path, redacted);
    const text = execFileSync("unzip", ["-p", path]).toString("utf8");
    expect(text).not.toContain(ZOMATO_UTR);
    expect(text).not.toContain(LATER_UTR);
    expect(text).not.toContain(CUSTOMER_ID);
    expect(text).not.toContain(PAN);
    expect(text).toContain("0201");
    expect(text).toContain("900002");
  });

  it("keeps an earlier business total when that window has no payout orders", async () => {
    const parsed = await parsePayoutWorkbook(await fixture("zomato-900002.xlsx"), "zomato", SALT);
    if (!parsed.ok) throw new Error(parsed.reason);
    const rollup = rollupMetrics(
      [
        {
          key: "gross_sales_paise",
          platform: "zomato",
          granularity: "day",
          periodStart: "2026-10-01",
          periodEnd: "2026-10-02",
          value: 10000,
          rowRole: "fact",
        },
      ],
      {
        platform: "zomato",
        from: "2026-10-01",
        to: "2026-10-02",
        today: "2026-12-01",
        basis: "order_date",
      },
      factsOf(parsed.payout),
    );
    expect(rollup.values.find((row) => row.key === "gross_sales_paise")?.value).toBe(10000);
    expect(rollup.gap).toBeUndefined();
  });

  it("keeps the other platform's business total beside a payout day", async () => {
    const parsed = await parsePayoutWorkbook(await fixture("zomato-900002.xlsx"), "zomato", SALT);
    if (!parsed.ok) throw new Error(parsed.reason);
    const dayGross = parsed.payout.orders
      .filter((order) => order.orderDate === "2026-10-26")
      .reduce((total, order) => total + (order.grossSalesPaise ?? 0), 0);
    expect(dayGross).toBeGreaterThan(0);
    const rollup = rollupMetrics(
      [
        {
          key: "gross_sales_paise",
          platform: "swiggy",
          granularity: "day",
          periodStart: "2026-10-26",
          periodEnd: "2026-10-27",
          value: 5000,
          rowRole: "fact",
        },
      ],
      {
        platform: "combined",
        from: "2026-10-26",
        to: "2026-10-27",
        today: "2026-12-01",
        basis: "order_date",
      },
      factsOf(parsed.payout),
    );
    expect(rollup.values.find((row) => row.key === "gross_sales_paise")?.value).toBe(
      5000 + dayGross,
    );
  });

  it("keeps two HyperBoost rows that have no invoice id", async () => {
    const parsed = await parsePayoutWorkbook(
      await swiggyAnnexure([
        ["HyperBoost", 1800, 1800, "2026-10-25", "2026-10-31", ""],
        ["HyperBoost", 900, 900, "2026-10-25", "2026-10-31", ""],
      ]),
      "swiggy",
      SALT,
    );
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(
      parsed.payout.adjustments.map((row) => [row.type, row.invoiceId, row.amountPaise]),
    ).toEqual([
      ["HyperBoost", "growth#2", 180000],
      ["HyperBoost", "growth#3", 90000],
    ]);
  });

  it("splits two adjustments that repeat an invoice id", async () => {
    const parsed = await parsePayoutWorkbook(
      await swiggyAnnexure([
        ["HyperBoost", 1800, 1800, "2026-10-25", "2026-10-31", "INV-1"],
        ["HyperBoost", 900, 900, "2026-10-25", "2026-10-31", "INV-1"],
      ]),
      "swiggy",
      SALT,
    );
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.payout.adjustments.map((row) => row.invoiceId)).toEqual(["INV-1", "INV-1#2"]);
  });

  it("adds restaurant GST when Zomato collected more than it paid under 9(5)", async () => {
    const parsed = await parsePayoutWorkbook(await zomatoGstRows(), "zomato", SALT);
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    const payout = parsed.payout;
    const row = (id: string) => {
      const index = payout.orders.findIndex((order) => order.platformOrderId === id);
      const order = payout.orders[index];
      const check = payout.checks[index];
      if (!order || check?.key !== "net_payout_paise") throw new Error(id);
      return { order, check };
    };

    // TCS is filled, AJ is 5% of the TCS base, and the old rebuild (CV − TCS) is ₹6.70 low.
    const tcs = row("9100001");
    expect(tcs.order.tcsPaise).toBe(100);
    expect(tcs.order.gstCollectedPaise).toBe(1000);
    expect(Math.abs(19900 - (tcs.order.netPayoutPaise ?? 0))).toBeGreaterThan(100);
    expect(tcs.order.netPayoutPaise).toBe(20570);
    expect(tcs.order.recomputedNetPaise).toBe(20570);
    expect(tcs.check.pass).toBe(true);
    expect(tcs.check.tolerance).toBe(100);

    const equal = row("9100002");
    expect(equal.order.gstCollectedPaise).toBe(500);
    expect(equal.order.recomputedNetPaise).toBe(10000);
    expect(equal.order.netPayoutPaise).toBe(10000);
    expect(equal.check.pass).toBe(true);

    const small = row("9100003");
    expect(Math.abs(10000 - (small.order.netPayoutPaise ?? 0))).toBeLessThanOrEqual(100);
    expect(small.order.recomputedNetPaise).toBe(10040);
    expect(small.check.pass).toBe(true);
    expect(small.check.tolerance).toBe(100);

    const blank = row("9100004");
    expect(Math.abs(20000 - (blank.order.netPayoutPaise ?? 0))).toBeGreaterThan(100);
    expect(blank.order.recomputedNetPaise).toBe(20670);
    expect(blank.check.pass).toBe(true);
  });

  it("rebuilds a Swiggy refund from the GST Swiggy deducted", async () => {
    const parsed = await parsePayoutWorkbook(await swiggyCancelRows(), "swiggy", SALT);
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    const payout = parsed.payout;
    const row = (id: string) => {
      const index = payout.orders.findIndex((order) => order.platformOrderId === id);
      const order = payout.orders[index];
      const check = payout.checks[index];
      if (!order || check?.key !== "net_payout_paise") throw new Error(id);
      return { order, check };
    };

    // Customer paid ₹197.40. Swiggy deducted 0 GST and the full paid amount.
    const customer = row("9200001");
    expect(customer.order.orderStatus).toBe("CANCELLED");
    expect(customer.order.cancelledBy).toBe("CUSTOMER");
    expect(customer.order.cvPaise).toBe(18800);
    expect(customer.order.gstCollectedPaise).toBe(940);
    expect(customer.order.gstDeductionPaise).toBe(0);
    expect(customer.order.complaintsCancellationChargesPaise).toBe(19740);
    expect(customer.order.netPayoutPaise).toBe(0);
    expect(customer.order.recomputedNetPaise).toBe(0);
    expect(customer.order.recomputedNetPaise).not.toBe(18800);
    expect(customer.check.pass).toBe(true);
    expect(customer.check.tolerance).toBe(100);

    const restaurant = row("9200002");
    expect(restaurant.order.cancelledBy).toBe("RESTAURANT");
    expect(restaurant.order.complaintsCancellationChargesPaise).toBe(940);
    expect(restaurant.order.netPayoutPaise).toBe(-940);
    expect(restaurant.order.recomputedNetPaise).toBe(-940);
    expect(restaurant.check.pass).toBe(true);

    const delivered = row("9200004");
    expect(delivered.order.orderStatus).toBe("DELIVERED");
    expect(delivered.order.gstCollectedPaise).toBe(500);
    expect(delivered.order.gstDeductionPaise).toBe(500);
    expect(delivered.order.recomputedNetPaise).toBe(10000);
    expect(delivered.order.netPayoutPaise).toBe(10000);
    expect(delivered.check.pass).toBe(true);

    const blankDeduction = row("9200005");
    expect(blankDeduction.order.gstCollectedPaise).toBe(1250);
    expect(blankDeduction.order.gstDeductionPaise).toBeNull();
    expect(blankDeduction.order.recomputedNetPaise).toBe(25000);
    expect(blankDeduction.order.recomputedNetPaise).not.toBe(26250);
    expect(blankDeduction.check.pass).toBe(true);

    const wrong = row("9200003");
    expect(wrong.order.recomputedNetPaise).toBe(10000);
    expect(wrong.order.netPayoutPaise).toBe(0);
    expect(wrong.check.pass).toBe(false);
    expect(wrong.check.gap).toBe(10000);
    expect(wrong.check.tolerance).toBe(100);
  });

  it("reads the GST and cancellation workbooks the same way through the label book", async () => {
    const book = seedLabelBook();
    for (const [bytes, platform] of [
      [await zomatoGstRows(), "zomato"],
      [await swiggyCancelRows(), "swiggy"],
      [await swiggyWithoutGstDeduction(), "swiggy"],
    ] as const) {
      expect(await parsePayoutWorkbook(bytes, platform, SALT, book)).toEqual(
        await parsePayoutWorkbook(bytes, platform, SALT),
      );
    }
  });

  it("keeps today's Swiggy rebuild when the file has no GST Deduction column", async () => {
    const parsed = await parsePayoutWorkbook(await swiggyWithoutGstDeduction(), "swiggy", SALT);
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    const order = parsed.payout.orders.find((row) => row.platformOrderId === "9200006");
    const check = parsed.payout.checks.find((row) => row.key === "net_payout_paise");
    expect(order?.gstCollectedPaise).toBe(1250);
    expect(order?.gstDeductionPaise).toBeNull();
    expect(order?.recomputedNetPaise).toBe(25000);
    expect(order?.recomputedNetPaise).not.toBe(26250);
    expect(order?.netPayoutPaise).toBe(25000);
    expect(check?.pass).toBe(true);
  });

  it("fills Zomato cycle totals from order rows when the breakup leaves them out", async () => {
    const parsed = await parsePayoutWorkbook(await zomatoOrdersWithoutBreakup(), "zomato", SALT);
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    const payout = parsed.payout;
    const listed = payout.orders.find((order) => order.platformOrderId === "9300001");
    const blank = payout.orders.find((order) => order.platformOrderId === "9300002");
    expect(listed?.gstDeductionPaise).toBe(150);
    expect(blank?.gstDeductionPaise).toBeNull();
    expect(payout.totals.grossSalesPaise).toBe(11_000);
    expect(payout.totals.discountPaise).toBe(200);
    expect(payout.totals.commissionPaise).toBe(1_250);
    expect(payout.totals.platformFeesPaise).toBe(300);
    expect(payout.totals.taxesPaise).toBe(100);
    expect(payout.totals.tcsPaise).toBe(50);
    expect(payout.totals.gstCollectedPaise).toBe(500);
    expect(payout.totals.tdsPaise).toBeNull();
    expect(payout.totals.adSpendPaise).toBe(24_000);
  });

  it("locks Q29 to Order Date and ignores a Delivery Date column", async () => {
    const parsed = await parsePayoutWorkbook(await zomatoOrdersWithDeliveryDate(), "zomato", SALT);
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    const order = parsed.payout.orders.find((row) => row.platformOrderId === "9300001");
    expect(order?.orderDate).toBe("2026-10-26");
    expect(order?.orderDate).not.toBe("2026-10-28");
  });

  it("takes Zomato complaint charges from the complaints line, not Other order level deductions", async () => {
    const both = await parsePayoutWorkbook(await zomatoBreakupComplaintsAndOther(), "zomato", SALT);
    expect(both.ok).toBe(true);
    if (!both.ok) return;
    expect(both.payout.totals.complaintsCancellationChargesPaise).toBe(5_000);
    expect(both.payout.totals.complaintsCancellationChargesPaise).not.toBe(99_900);

    const onlyOther = await parsePayoutWorkbook(
      await zomatoBreakupOtherDeductionsOnly(),
      "zomato",
      SALT,
    );
    expect(onlyOther.ok).toBe(true);
    if (!onlyOther.ok) return;
    expect(onlyOther.payout.totals.complaintsCancellationChargesPaise).toBeNull();
  });
});

const require = createRequire(import.meta.url);

interface SyntheticSheet {
  addRow(values: unknown[]): { getCell(index: number): { value: unknown } };
  getCell(address: string): { value: unknown };
}

function swiggyAnnexure(growthRows: unknown[][]): Promise<Uint8Array> {
  const { Workbook } = require("exceljs") as {
    Workbook: new () => {
      addWorksheet(name: string): SyntheticSheet;
      xlsx: { writeBuffer(): Promise<ArrayBuffer> };
    };
  };
  const book = new Workbook();
  const summary = book.addWorksheet("Summary");
  for (const line of [
    "Test Kitchen",
    "Test Area",
    "Testcity",
    "Rest. ID - 900001",
    "25 October - 31 October",
  ]) {
    summary.addRow([line]);
  }
  const orders = book.addWorksheet("Order Level");
  orders.addRow([
    "Order ID",
    "Order Date",
    "Order Status",
    "Item Total",
    "Net Payout",
    "Settlement Date",
  ]);
  orders.addRow(["100001", "2026-10-25", "Delivered", 100, 100, "2026-11-03"]);
  orders.addRow(["100002", "2026-10-31", "Delivered", 80, 80, "2026-11-03"]);
  const growth = book.addWorksheet("Growth Investments and Other De");
  growth.addRow([
    "Adjustment Type",
    "Total Amount",
    "Settled Amount",
    "Period From",
    "Period To",
    "Invoice Number",
  ]);
  for (const row of growthRows) growth.addRow(row);
  return book.xlsx.writeBuffer().then((buffer) => new Uint8Array(buffer));
}

function syntheticWorkbook(fill: (book: { addWorksheet(name: string): SyntheticSheet }) => void) {
  const { Workbook } = require("exceljs") as {
    Workbook: new () => {
      addWorksheet(name: string): SyntheticSheet;
      xlsx: { writeBuffer(): Promise<ArrayBuffer> };
    };
  };
  const book = new Workbook();
  fill(book);
  return book.xlsx.writeBuffer().then((buffer) => new Uint8Array(buffer));
}

function zomatoOrdersWithoutBreakup(): Promise<Uint8Array> {
  return syntheticWorkbook((book) => {
    const summary = book.addWorksheet("Summary");
    summary.addRow(["Restaurant ID", "900004"]);
    summary.addRow(["Restaurant name", "Test Kitchen"]);
    summary.addRow(["City", "Testcity"]);
    summary.addRow(["26 October 2026 - 1 November 2026"]);
    const orders = book.addWorksheet("Order Level");
    orders.addRow([
      "Order ID",
      "Order Date",
      "Order status",
      "Subtotal",
      "Packaging charge",
      "Promo discount",
      "Service fee",
      "Payment mechanism fee",
      "Taxes on service fees",
      "Tax collected at source",
      "Total GST collected from customers",
      "GST to be paid by Restaurant partner to Govt.",
      "Order level payout",
      "Settlement status",
    ]);
    orders.addRow([
      "9300001",
      "2026-10-26",
      "DELIVERED",
      "100.00",
      "10.00",
      "2.00",
      "12.50",
      "3.00",
      "1.00",
      "0.50",
      "5.00",
      "1.50",
      "80.00",
      "settled",
    ]);
    orders.addRow([
      "9300002",
      "2026-10-27",
      "DELIVERED",
      "0.00",
      "0.00",
      "0.00",
      "0.00",
      "0.00",
      "0.00",
      "0.00",
      "0.00",
      null,
      "0.00",
      "settled",
    ]);
    const ads = book.addWorksheet("Addition deductions details");
    ads.addRow(["A) Other deductions"]);
    ads.addRow(["Type", "Invoice", "Period", "Adjusted"]);
    ads.addRow(["ADS", "80110201", "26 October 2026 - 1 November 2026", "240.00"]);
  });
}

function zomatoGstRows(): Promise<Uint8Array> {
  return syntheticWorkbook((book) => {
    const summary = book.addWorksheet("Summary");
    summary.addRow(["Restaurant ID", "900003"]);
    summary.addRow(["Restaurant name", "Test Kitchen"]);
    summary.addRow(["City", "Testcity"]);
    summary.addRow(["26 October 2026 - 31 October 2026"]);
    const orders = book.addWorksheet("Order Level");
    orders.addRow([
      "Order ID",
      "Order Date",
      "Order status",
      "Commissionable value",
      "Service fee",
      "Payment mechanism fee",
      "Taxes on service fees",
      "TDS 194O",
      "Applicable amount for TCS",
      "Tax collected at source",
      "TCS IGST",
      "Total GST collected from customers",
      "GST paid by Zomato on behalf of restaurant - under section 9(5)",
      "GST to be paid by Restaurant partner to Govt.",
      "Net Additions",
      "Order level payout",
      "Settlement status",
    ]);
    const line = (
      id: string,
      date: string,
      cv: string,
      tcsBase: string,
      tcs: string,
      gst: string,
      gst95: string,
      restaurantGst: string | null,
      payout: string,
    ) =>
      orders.addRow([
        id,
        date,
        "DELIVERED",
        cv,
        "0.00",
        "0.00",
        "0.00",
        "0.00",
        tcsBase,
        tcs,
        null,
        gst,
        gst95,
        restaurantGst,
        "0.00",
        payout,
        "settled",
      ]);
    // AJ = 5% of the TCS base. Printed payout is the old rebuild plus that gap.
    line("9100001", "2026-10-26", "200.00", "134.00", "1.00", "10.00", "3.30", "6.70", "205.70");
    line("9100002", "2026-10-27", "100.00", "0.00", "0.00", "5.00", "5.00", null, "100.00");
    line("9100003", "2026-10-28", "100.00", "0.00", "0.00", "10.40", "10.00", null, "100.40");
    line("9100004", "2026-10-31", "200.00", "0.00", "0.00", "10.00", "3.30", null, "206.70");
  });
}

function swiggyCancelRows(): Promise<Uint8Array> {
  return syntheticWorkbook((book) => {
    const summary = book.addWorksheet("Summary");
    for (const line of [
      "Test Kitchen",
      "Test Area",
      "Testcity",
      "Rest. ID - 900004",
      "25 October - 31 October",
    ]) {
      summary.addRow([line]);
    }
    const orders = book.addWorksheet("Order Level");
    orders.addRow([
      "Order ID",
      "Order Date",
      "Order Status",
      "Cancelled By",
      "Item Total",
      "Net Bill",
      "GST collected",
      "GST Deduction",
      "Complaint & Cancellation Charges",
      "Net Payout",
      "Settlement Date",
    ]);
    const line = (
      id: string,
      date: string,
      status: string,
      cancelledBy: string,
      bill: string,
      gst: string | null,
      deduction: string | null,
      charge: string,
      payout: string,
    ) =>
      orders.addRow([
        id,
        date,
        status,
        cancelledBy,
        bill,
        bill,
        gst,
        deduction,
        charge,
        payout,
        "2026-11-03",
      ]);
    line("9200001", "2026-10-25", "cancelled", "CUSTOMER", "188.00", "9.40", "0", "197.40", "0.00");
    line("9200002", "2026-10-26", "cancelled", "RESTAURANT", "0.00", null, null, "9.40", "-9.40");
    line("9200003", "2026-10-31", "delivered", "", "100.00", null, null, "0.00", "0.00");
    line("9200004", "2026-10-27", "delivered", "", "100.00", "5.00", "5.00", "0.00", "100.00");
    line("9200005", "2026-10-28", "delivered", "", "250.00", "12.50", null, "0.00", "250.00");
  });
}

function swiggyWithoutGstDeduction(): Promise<Uint8Array> {
  return syntheticWorkbook((book) => {
    const summary = book.addWorksheet("Summary");
    for (const line of [
      "Test Kitchen",
      "Test Area",
      "Testcity",
      "Rest. ID - 900004",
      "25 October - 31 October",
    ]) {
      summary.addRow([line]);
    }
    const orders = book.addWorksheet("Order Level");
    orders.addRow([
      "Order ID",
      "Order Date",
      "Order Status",
      "Item Total",
      "Net Bill",
      "GST collected",
      "Net Payout",
      "Settlement Date",
    ]);
    orders.addRow([
      "9200006",
      "2026-10-28",
      "delivered",
      "250.00",
      "250.00",
      "12.50",
      "250.00",
      "2026-11-03",
    ]);
  });
}

function hash(id: string): string {
  return createHmac("sha256", SALT).update(id).digest("hex");
}

function expected(platform: "zomato" | "swiggy", restaurantId: string, name = "Test Kitchen") {
  return {
    platform,
    report: "payout" as const,
    restaurantId,
    name,
    city: "Testcity",
    periodStart: platform === "swiggy" ? "2026-10-25" : "2026-10-26",
    periodEnd: platform === "swiggy" ? "2026-11-01" : "2026-11-02",
  };
}

function factsOf(payout: ParsedPayoutFile): {
  orders: PayoutOrderFact[];
  adjustments: PayoutAdjustmentFact[];
  cycles: PayoutCycleFact[];
} {
  return {
    orders: payout.orders.map((order) => ({
      platform: payout.cycleId.startsWith("swiggy") ? "swiggy" : "zomato",
      orderDate: order.orderDate,
      settlementStatus: order.settlementStatus,
      settlementDate: order.settlementDate,
      customerHash: order.customerHash,
      grossSalesPaise: order.grossSalesPaise ?? 0,
      discountPaise: order.discountPaise ?? 0,
      commissionPaise: order.commissionPaise ?? 0,
      platformFeesPaise: order.platformFeesPaise ?? 0,
      taxesPaise: order.taxesPaise ?? 0,
      tdsPaise: order.tdsPaise ?? 0,
      tcsPaise: order.tcsPaise ?? 0,
      cvPaise: order.cvPaise ?? 0,
      gstCollectedPaise: order.gstCollectedPaise ?? 0,
      complaintsCancellationChargesPaise: order.complaintsCancellationChargesPaise ?? 0,
      netPayoutPaise: order.netPayoutPaise ?? 0,
      paidAmountPaise: order.paidAmountPaise,
    })),
    adjustments: payout.adjustments.map((row) => ({
      platform: payout.cycleId.startsWith("swiggy") ? "swiggy" : "zomato",
      type: row.type,
      periodFrom: row.periodFrom,
      periodTo: row.periodTo,
      amountPaise: row.amountPaise,
      bookedCycle: row.bookedCycle,
      settlementDate: payout.settlementDate,
      settlementStatus: payout.settlementStatus,
    })),
    cycles: [
      {
        platform: payout.cycleId.startsWith("swiggy") ? "swiggy" : "zomato",
        settlementStatus: payout.settlementStatus,
        settlementDate: payout.settlementDate,
        platformNetPayoutPaise: payout.totals.platformNetPayoutPaise,
        paidAmountPaise: payout.totals.paidAmountPaise,
      },
    ],
  };
}

function value(rows: Array<{ key: string; value: number | null }>, key: string): number | null {
  return rows.find((row) => row.key === key)?.value ?? null;
}

function zomatoOrdersWithDeliveryDate(): Promise<Uint8Array> {
  return syntheticWorkbook((book) => {
    const summary = book.addWorksheet("Summary");
    summary.addRow(["Restaurant ID", "900004"]);
    summary.addRow(["Restaurant name", "Test Kitchen"]);
    summary.addRow(["City", "Testcity"]);
    summary.addRow(["26 October 2026 - 1 November 2026"]);
    const orders = book.addWorksheet("Order Level");
    orders.addRow([
      "Order ID",
      "Order Date",
      "Delivery Date",
      "Order status",
      "Subtotal",
      "Packaging charge",
      "Promo discount",
      "Service fee",
      "Payment mechanism fee",
      "Taxes on service fees",
      "Tax collected at source",
      "Total GST collected from customers",
      "GST to be paid by Restaurant partner to Govt.",
      "Order level payout",
      "Settlement status",
    ]);
    orders.addRow([
      "9300001",
      "2026-10-26",
      "2026-10-28",
      "DELIVERED",
      "100.00",
      "10.00",
      "2.00",
      "12.50",
      "3.00",
      "1.00",
      "0.50",
      "5.00",
      "1.50",
      "80.00",
      "settled",
    ]);
  });
}

function zomatoBreakupBook(lines: Array<[string, string]>): Promise<Uint8Array> {
  return syntheticWorkbook((book) => {
    const summary = book.addWorksheet("Summary");
    summary.addRow(["Restaurant ID", "900004"]);
    summary.addRow(["Restaurant name", "Test Kitchen"]);
    summary.addRow(["City", "Testcity"]);
    summary.addRow(["26 October 2026 - 1 November 2026"]);
    const orders = book.addWorksheet("Order Level");
    orders.addRow([
      "Order ID",
      "Order Date",
      "Order status",
      "Subtotal",
      "Order level payout",
      "Settlement status",
    ]);
    orders.addRow(["9300001", "2026-10-26", "DELIVERED", "100.00", "80.00", "settled"]);
    const breakup = book.addWorksheet("Payout Breakup");
    breakup.addRow(["Particular", "Total"]);
    for (const row of lines) breakup.addRow(row);
    breakup.addRow(["Net Payout", "80.00"]);
  });
}

function zomatoBreakupComplaintsAndOther(): Promise<Uint8Array> {
  return zomatoBreakupBook([
    ["D Other order level deductions", "999.00"],
    ["Customer Compensation/Recoupment", "50.00"],
  ]);
}

function zomatoBreakupOtherDeductionsOnly(): Promise<Uint8Array> {
  return zomatoBreakupBook([["D Other order level deductions", "999.00"]]);
}

describe("zomato paid amount and ingest UTR", () => {
  it("recovers Amount Settled with Zomato's F59 = D59 + E59 formula and matches expected", async () => {
    const parsed = await parsePayoutWorkbook(await zomatoD59FormulaWorkbook(), "zomato", SALT);
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    // D59 = 100.004 + 80.004 + 50 + 15 - 30 - 5 - 8 = 202.008
    // E59 = 25 (CANCELLED settled refund, excluded from D59)
    // F59 = 227.008 → 22,701 paise when rupees are summed before rounding.
    // Rounding each row first would drift to 22,700. Using the
    // "Total Deductions (A) + (B) + (C)" decoy as deductions would be 12,801.
    expect(parsed.payout.totals.paidAmountPaise).toBe(22_701);
    expect(parsed.payout.totals.paidAmountPaise).not.toBe(22_700);
    expect(parsed.payout.totals.paidAmountPaise).not.toBe(12_801);
    expect(parsed.payout.totals.paidAmountPaise).not.toBe(25_501);
    expect(parsed.payout.settlementStatus).toBe("settled");
    const money = checkMoney({
      expectedPaise: 22_701,
      paidAmountPaise: parsed.payout.totals.paidAmountPaise,
      from: "2026-10-26",
      to: "2026-11-02",
      today: "2026-11-10",
      orderCount: 4,
      settlementStatus: parsed.payout.settlementStatus,
    });
    expect(money.status).toBe("matched");
    expect(money.deltaPaise).toBe(0);
  });

  it("leaves paid null and pending_settlement on an all-pending Zomato workbook", async () => {
    const parsed = await parsePayoutWorkbook(await zomatoAllPendingWorkbook(), "zomato", SALT);
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.payout.totals.paidAmountPaise).toBeNull();
    expect(parsed.payout.settlementStatus).toBe("pending");
    const money = checkMoney({
      expectedPaise: 20_000,
      paidAmountPaise: parsed.payout.totals.paidAmountPaise,
      from: "2026-10-26",
      to: "2026-11-02",
      today: "2026-11-10",
      orderCount: 2,
      settlementStatus: parsed.payout.settlementStatus,
    });
    expect(money.status).toBe("pending_settlement");
    expect(money.reason).toBe("This payout has not settled yet.");
    expect(money.deltaPaise).toBeNull();
  });

  it("leaves paid null and pending_settlement when a Zomato cycle is only partially pending", async () => {
    const parsed = await parsePayoutWorkbook(await zomatoPartialPendingWorkbook(), "zomato", SALT);
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.payout.totals.paidAmountPaise).toBeNull();
    expect(parsed.payout.settlementStatus).toBe("pending");
    const money = checkMoney({
      expectedPaise: 18_000,
      paidAmountPaise: parsed.payout.totals.paidAmountPaise,
      from: "2026-10-26",
      to: "2026-11-02",
      today: "2026-11-10",
      orderCount: 2,
      settlementStatus: parsed.payout.settlementStatus,
    });
    expect(money.status).toBe("pending_settlement");
    expect(money.reason).toBe("This payout has not settled yet.");
    expect(money.deltaPaise).toBeNull();
  });

  it("keeps a genuine numeric 0 Amount Settled instead of overwriting it", async () => {
    const parsed = await parsePayoutWorkbook(await zomatoGenuineZeroSettled(), "zomato", SALT);
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.payout.totals.paidAmountPaise).toBe(0);
    expect(parsed.payout.totals.paidAmountPaise).not.toBe(13_000);
    expect(parsed.payout.settlementStatus).toBe("settled");
  });

  it("does not run the Zomato order-sum fallback on a Swiggy annexure with no paid figure", async () => {
    const parsed = await parsePayoutWorkbook(await swiggyMissingPaid(), "swiggy", SALT);
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.payout.totals.paidAmountPaise).toBeNull();
    expect(
      parsed.payout.orders.reduce((total, order) => total + (order.netPayoutPaise ?? 0), 0),
    ).toBe(18_000);
  });

  it("flags a label-book miss instead of silently guessing the column", async () => {
    const parsed = await parsePayoutWorkbook(
      await zomatoLabelBookMissWorkbook(),
      "zomato",
      SALT,
      bookMissingComplaintsAlias(),
    );
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.payout.orders[0]?.pendingFields).toContain("complaintsCancellationChargesPaise");
    expect(parsed.payout.orders[0]?.complaintsCancellationChargesPaise).toBeNull();
    expect(parsed.payout.totals.pendingFields).toContain("complaintsCancellationChargesPaise");
    expect(parsed.payout.totals.complaintsCancellationChargesPaise).toBeNull();
    expect(parsed.payout.totals.complaintsCancellationChargesPaise).not.toBe(1_500);
  });

  it("falls back to the Order Level compensation column when the Breakup row is absent", async () => {
    const zero = await parsePayoutWorkbook(await zomatoComplaintsOnOrders(0, 0), "zomato", SALT);
    expect(zero.ok).toBe(true);
    if (!zero.ok) return;
    expect(zero.payout.totals.complaintsCancellationChargesPaise).toBe(0);

    const summed = await parsePayoutWorkbook(await zomatoComplaintsOnOrders(15, 5), "zomato", SALT);
    expect(summed.ok).toBe(true);
    if (!summed.ok) return;
    expect(summed.payout.totals.complaintsCancellationChargesPaise).toBe(2_000);
  });

  it("rejects non-UTR junk such as down, Download, or a short letters-only word on ingest", async () => {
    const parsed = await parsePayoutWorkbook(await zomatoJunkUtr(), "zomato", SALT);
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.payout.utrLast4).toBeNull();
    expect(parsed.payout.orders.every((order) => order.utrLast4 == null)).toBe(true);
  });
});

function zomatoKitchen(book: { addWorksheet(name: string): SyntheticSheet }, id = "900005") {
  const summary = book.addWorksheet("Summary");
  summary.addRow(["Restaurant ID", id]);
  summary.addRow(["Restaurant name", "Test Kitchen"]);
  summary.addRow(["City", "Testcity"]);
  summary.addRow(["26 October 2026 - 1 November 2026"]);
  return summary;
}

function setStaleFormula(cell: { value: unknown }) {
  cell.value = { formula: "IFERROR(1,0)", result: 0 };
}

function zomatoD59FormulaWorkbook(): Promise<Uint8Array> {
  return syntheticWorkbook((book) => {
    zomatoKitchen(book, "900007");
    const orders = book.addWorksheet("Order Level");
    orders.addRow([
      "Order ID",
      "Order Date",
      "Order status",
      "Order level payout",
      "Settlement status",
      "Unsettled Amount",
    ]);
    orders.addRow(["9600001", "2026-10-26", "DELIVERED", "100.004", "Settled", "0.00"]);
    orders.addRow(["9600002", "2026-10-27", "DELIVERED", "80.004", "Settled", "0.00"]);
    orders.addRow(["9600003", "2026-10-28", "DELIVERED", "50.00", "Settled", "0.00"]);
    orders.addRow(["9600004", "2026-10-29", "CANCELLED", "25.00", "Settled", "0.00"]);
    const additions = book.addWorksheet("Addition Deductions Details");
    additions.addRow([
      "Type",
      "Invoice No",
      "Deduction time period",
      "Total amount",
      "Adjusted amount",
      "Outstanding amount",
    ]);
    additions.addRow(["Total Additions", "", "", "15.00", "15.00", "0.00"]);
    additions.addRow(["Total Ads & miscellaneous services", "", "", "30.00", "30.00", "0.00"]);
    additions.addRow(["Total Hyperpure", "", "", "5.00", "5.00", "0.00"]);
    additions.addRow(["Total Deductions (A) + (B) + (C)", "", "", "99.00", "99.00", "0.00"]);
    additions.addRow(["Total deductions", "", "", "8.00", "8.00", "0.00"]);
    const breakup = book.addWorksheet("Payout Breakup");
    breakup.addRow(["Particular", "Delivered Orders", "Cancelled/ Rejected Orders", "Total"]);
    breakup.addRow(["Net Payout", "0", "0", "0"]);
    const settled = breakup.addRow(["Amount Settled", 0, 0, 0]);
    setStaleFormula(settled.getCell(2));
    setStaleFormula(settled.getCell(3));
    setStaleFormula(settled.getCell(4));
  });
}

function zomatoAllPendingWorkbook(): Promise<Uint8Array> {
  return syntheticWorkbook((book) => {
    zomatoKitchen(book, "900011");
    const orders = book.addWorksheet("Order Level");
    orders.addRow([
      "Order ID",
      "Order Date",
      "Order status",
      "Order level payout",
      "Settlement status",
      "Unsettled Amount",
    ]);
    orders.addRow(["9610001", "2026-10-26", "DELIVERED", "120.00", "Pending", "120.00"]);
    orders.addRow(["9610002", "2026-10-27", "DELIVERED", "80.00", "Pending", "80.00"]);
    const breakup = book.addWorksheet("Payout Breakup");
    breakup.addRow(["Particular", "Delivered Orders", "Cancelled/ Rejected Orders", "Total"]);
    breakup.addRow(["Net Payout", "0", "0", "0"]);
    const settled = breakup.addRow(["Amount Settled", 0, 0, 0]);
    setStaleFormula(settled.getCell(2));
    setStaleFormula(settled.getCell(3));
    setStaleFormula(settled.getCell(4));
  });
}

function zomatoPartialPendingWorkbook(): Promise<Uint8Array> {
  return syntheticWorkbook((book) => {
    zomatoKitchen(book, "900012");
    const orders = book.addWorksheet("Order Level");
    orders.addRow([
      "Order ID",
      "Order Date",
      "Order status",
      "Order level payout",
      "Settlement status",
      "Unsettled Amount",
    ]);
    orders.addRow(["9620001", "2026-10-26", "DELIVERED", "100.00", "Settled", "0.00"]);
    orders.addRow(["9620002", "2026-10-27", "DELIVERED", "80.00", "Pending", "80.00"]);
    const breakup = book.addWorksheet("Payout Breakup");
    breakup.addRow(["Particular", "Delivered Orders", "Cancelled/ Rejected Orders", "Total"]);
    breakup.addRow(["Net Payout", "0", "0", "0"]);
    const settled = breakup.addRow(["Amount Settled", 0, 0, 0]);
    setStaleFormula(settled.getCell(2));
    setStaleFormula(settled.getCell(3));
    setStaleFormula(settled.getCell(4));
  });
}

function zomatoGenuineZeroSettled(): Promise<Uint8Array> {
  return syntheticWorkbook((book) => {
    zomatoKitchen(book, "900008");
    const orders = book.addWorksheet("Order Level");
    orders.addRow([
      "Order ID",
      "Order Date",
      "Order status",
      "Order level payout",
      "Settlement status",
      "Unsettled Amount",
    ]);
    orders.addRow(["9400001", "2026-10-26", "DELIVERED", "80.00", "settled", "0.00"]);
    orders.addRow(["9400002", "2026-10-27", "DELIVERED", "50.00", "settled", "0.00"]);
    const breakup = book.addWorksheet("Payout Breakup");
    breakup.addRow(["Particular", "Delivered Orders", "Cancelled/ Rejected Orders", "Total"]);
    breakup.addRow(["Net Payout", "130.00", "0.00", "130.00"]);
    breakup.addRow(["Amount Settled", 0, 0, 0]);
  });
}

function zomatoLabelBookMissWorkbook(): Promise<Uint8Array> {
  return syntheticWorkbook((book) => {
    zomatoKitchen(book, "900010");
    const orders = book.addWorksheet("Order Level");
    const headers = [
      "Order ID",
      "Order Date",
      "Order status",
      "Subtotal",
      "Packaging charge",
      "Promo discount",
      "Restaurant discount",
      "Service fee",
      "Payment mechanism fee",
      "Taxes on service fees",
      "TDS 194O amount",
      "Tax collected at source",
      "Customer Compensation/Recoupment",
      "Net Additions",
      "Commissionable value",
      "Total GST collected from customers",
      "GST paid by Zomato on behalf of restaurant - under section 9(5)",
      "Order level payout",
      "Settlement date",
      "Cancelled by",
      "Bank UTR",
      "Customer ID",
      "Settlement status",
      "Paid amount",
    ];
    orders.addRow(headers);
    orders.addRow([
      "9700011",
      "2026-10-26",
      "DELIVERED",
      "100.00",
      "10.00",
      "0.00",
      "0.00",
      "12.00",
      "3.00",
      "2.00",
      "1.00",
      "0.50",
      "15.00",
      "0.00",
      "110.00",
      "5.00",
      "1.50",
      "80.00",
      "2026-11-04",
      "",
      "TESTUTRZZ000111",
      "cust-1",
      "settled",
      "80.00",
    ]);
    const breakup = book.addWorksheet("Payout Breakup");
    breakup.addRow(["Particular", "Delivered Orders", "Cancelled/ Rejected Orders", "Total"]);
    breakup.addRow(["Net Payout", "80.00", "0.00", "80.00"]);
    breakup.addRow(["Amount Settled", "80.00", "0.00", "80.00"]);
  });
}

function zomatoComplaintsOnOrders(first: number, second: number): Promise<Uint8Array> {
  return syntheticWorkbook((book) => {
    zomatoKitchen(book, "900009");
    const orders = book.addWorksheet("Order Level");
    orders.addRow([
      "Order ID",
      "Order Date",
      "Order status",
      "Customer Compensation/Recoupment",
      "Order level payout",
      "Settlement status",
    ]);
    orders.addRow(["9700001", "2026-10-26", "DELIVERED", first.toFixed(2), "80.00", "settled"]);
    orders.addRow(["9700002", "2026-10-27", "DELIVERED", second.toFixed(2), "50.00", "settled"]);
    const breakup = book.addWorksheet("Payout Breakup");
    breakup.addRow(["Particular", "Delivered Orders", "Cancelled/ Rejected Orders", "Total"]);
    breakup.addRow(["Net Payout", "80.00", "0.00", "130.00"]);
    breakup.addRow(["Amount Settled", "130.00", "0.00", "130.00"]);
  });
}

function bookMissingComplaintsAlias(): LabelBook {
  const seeded = seedLabelBook();
  return {
    slots: seeded.slots,
    aliases: seeded.aliases.map((alias) =>
      alias.slotId === "zomato.payout.order_level.complaints" && alias.role === "read"
        ? {
            ...alias,
            label: "Legacy complaint line",
            normLabel: "legacy complaint line",
            includeTokens: ["legacy complaint line"],
          }
        : alias,
    ),
  };
}

function swiggyMissingPaid(): Promise<Uint8Array> {
  return syntheticWorkbook((book) => {
    const summary = book.addWorksheet("Summary");
    for (const line of [
      "Test Kitchen",
      "Test Area",
      "Testcity",
      "Rest. ID - 900001",
      "25 October - 31 October",
    ]) {
      summary.addRow([line]);
    }
    const orders = book.addWorksheet("Order Level");
    orders.addRow(["Order ID", "Order Date", "Order Status", "Item Total", "Net Payout"]);
    orders.addRow(["100001", "2026-10-25", "Delivered", 100, 100]);
    orders.addRow(["100002", "2026-10-31", "Delivered", 80, 80]);
    const growth = book.addWorksheet("Growth Investments and Other De");
    growth.addRow([
      "Adjustment Type",
      "Total Amount",
      "Settled Amount",
      "Period From",
      "Period To",
      "Invoice Number",
    ]);
  });
}

function zomatoJunkUtr(): Promise<Uint8Array> {
  return syntheticWorkbook((book) => {
    const summary = book.addWorksheet("Summary");
    summary.addRow(["Restaurant ID", "900006"]);
    summary.addRow(["Restaurant name", "Test Kitchen"]);
    summary.addRow(["City", "Testcity"]);
    summary.addRow(["26 October 2026 - 1 November 2026"]);
    summary.addRow(["Bank UTR", "down"]);
    const orders = book.addWorksheet("Order Level");
    orders.addRow([
      "Order ID",
      "Order Date",
      "Order status",
      "Subtotal",
      "Order level payout",
      "Settlement status",
      "Bank UTR",
    ]);
    orders.addRow(["9500001", "2026-10-26", "DELIVERED", "100.00", "80.00", "settled", "Download"]);
    orders.addRow(["9500002", "2026-10-27", "DELIVERED", "90.00", "50.00", "settled", "ab"]);
  });
}

describe("payout order item total and packaging", () => {
  it("keeps item total and packaging on every Zomato status; gross stays delivered-only", async () => {
    const parsed = await parsePayoutWorkbook(await fixture("zomato-900002.xlsx"), "zomato", SALT);
    if (!parsed.ok) throw new Error(parsed.reason);
    for (const order of parsed.payout.orders) {
      expect(order.itemTotalPaise).not.toBeNull();
      expect(order.packagingPaise).not.toBeNull();
      const parts = (order.itemTotalPaise ?? 0) + (order.packagingPaise ?? 0);
      expect(order.grossSalesPaise).toBe(order.orderStatus === "DELIVERED" ? parts : 0);
    }
    const cancelled = parsed.payout.orders.filter((order) => order.orderStatus !== "DELIVERED");
    expect(cancelled.some((order) => (order.itemTotalPaise ?? 0) > 0)).toBe(true);
  });

  it("keeps Swiggy item total and packaging that add up to gross", async () => {
    const parsed = await parsePayoutWorkbook(await fixture("swiggy-900001.xlsx"), "swiggy", SALT);
    if (!parsed.ok) throw new Error(parsed.reason);
    for (const order of parsed.payout.orders) {
      expect((order.itemTotalPaise ?? 0) + (order.packagingPaise ?? 0)).toBe(order.grossSalesPaise);
    }
    expect(parsed.payout.orders.some((order) => (order.packagingPaise ?? 0) > 0)).toBe(true);
  });
});
