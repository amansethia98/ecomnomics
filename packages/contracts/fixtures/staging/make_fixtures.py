"""Writes the synthetic staging fixtures used by the staging-import tests.

Every name, code, id and figure here is made up. The envelope and the
rowsSha256 rule follow the staging spec: SHA-256 of
json.dumps(rows, sort_keys=True, ensure_ascii=False), file written with
json.dump(..., ensure_ascii=False, indent=1). Run: python3 make_fixtures.py,
then Biome re-indents the files; that does not change the rows hash.
"""
import hashlib
import json
import os

HERE = os.path.dirname(os.path.abspath(__file__))
OUTLET = "__OUTLET_ID__"


def write(name, report, platform, platform_outlet_id, ps, pe, granularity, rows):
    body = json.dumps(rows, sort_keys=True, ensure_ascii=False)
    doc = {
        "schema": f"ecomnomics.staging.{report}", "schemaVersion": 1, "platform": platform,
        "report": report, "outletId": OUTLET, "platformOutletId": platform_outlet_id,
        "granularity": granularity, "periodStart": ps, "periodEnd": pe, "periodEndExclusive": True,
        "fetchedAt": "2026-03-10T03:00:00+05:30", "runId": "fixture-run-1", "source": "payout_workbook",
        "rowCount": len(rows), "rowsSha256": hashlib.sha256(body.encode()).hexdigest(),
        "previousRowsSha256": None, "rows": rows,
    }
    with open(os.path.join(HERE, name), "w") as f:
        json.dump(doc, f, ensure_ascii=False, indent=1)
        f.write("\n")


def z_cycle(key, name, code, no_offer, delivered, all_, subtotal, promo, other):
    pct = round(promo * 100 / subtotal, 2) if subtotal else None
    return dict(platform="zomato", periodStart="2026-03-02", periodEnd="2026-03-09", channel=None,
                offerKey=key, offerName=name, offerCode=code, isNoOffer=no_offer, restaurantSharePct=None,
                ordersDelivered=delivered, ordersAll=all_, subtotalDeliveredPaise=subtotal,
                promoDiscountPaise=promo, otherDiscountPaise=other, gmvPaise=None,
                effectiveDiscountPct=pct, source="zomato_payout_order_level")


write("zomato-offers.json", "offers", "zomato", "Z-TEST-0001", "2026-03-02", "2026-03-09", "payout_cycle", [
    z_cycle("NA", "NA", None, True, 10, 11, 250000, 0, 0),
    z_cycle("Sample Promo TRYNEW50", "Sample Promo TRYNEW50", "TRYNEW50", False, 8, 9, 200000, 25000, 0),
    z_cycle("Sample Deal ₹99 FLAT99", "Sample Deal ₹99 FLAT99", "FLAT99", False, 4, 4, 80000, 8000, 1500),
])


def z_day(date, key, delivered, all_, subtotal, promo, other):
    return dict(platform="zomato", date=date, channel=None, offerKey=key, ordersDelivered=delivered,
                ordersAll=all_, subtotalDeliveredPaise=subtotal, promoDiscountPaise=promo,
                otherDiscountPaise=other)


# 2026-03-01 is before the cycle (order date vs settlement); 2026-03-05 has no orders.
write("zomato-offers-daily.json", "offers_daily", "zomato", "Z-TEST-0001", "2026-03-02", "2026-03-09", "day", [
    z_day("2026-03-01", "NA", 1, 1, 20000, 0, 0),
    z_day("2026-03-02", "NA", 5, 6, 130000, 0, 0),
    z_day("2026-03-02", "Sample Promo TRYNEW50", 4, 4, 100000, 12500, 0),
    z_day("2026-03-03", "NA", 4, 4, 100000, 0, 0),
    z_day("2026-03-03", "Sample Promo TRYNEW50", 4, 5, 100000, 12500, 0),
    z_day("2026-03-04", "Sample Deal ₹99 FLAT99", 4, 4, 80000, 8000, 1500),
])


def s_cycle(channel, key, name, code, share, orders, discount, gmv, pct, validity, target, instance=1):
    return dict(instance=instance, platform="swiggy", periodStart="2026-03-02", periodEnd="2026-03-09", channel=channel,
                offerKey=key, offerName=name, offerCode=code, campaignId=None,
                isItemLevel=name.lower().startswith("item level"), validity=validity,
                restaurantSharePct=share, ordersAll=orders, discountPaise=discount, gmvPaise=gmv,
                effectiveDiscountPct=pct, targetCustomers=target, source="swiggy_discount_summary")


write("swiggy-offers.json", "offers", "swiggy", "S-TEST-0001", "2026-03-02", "2026-03-09", "payout_cycle", [
    s_cycle("swiggy", "TESTSAVE", "TESTSAVE [Flat 60 off]", "TESTSAVE", 100.0, 7, 42000, None, None, "2026-03-01 to 2026-03-31", "All"),
    s_cycle("swiggy", "Item level discounts and Cashbacks", "Item level discounts and Cashbacks", None, 50.0, 3, 9000, None, None, None, None),
    s_cycle("toing", "TESTSAVE", "TESTSAVE [Flat 60 off]", "TESTSAVE", 100.0, 2, 12000, None, None, "2026-03-01 to 2026-03-31", "New"),
    # Weekly files can list the same offer twice in one block; instance tells them apart.
    s_cycle("toing", "TESTSAVE", "TESTSAVE [Flat 60 off]", "TESTSAVE", 100.0, 1, 6000, None, None, "2026-03-01 to 2026-03-31", "New", 2),
])


def ads_day(date, spend, sales, ad_orders, total_orders, delivery):
    return dict(platform="zomato", date=date, adSpendPaise=spend, adSalesPaise=sales, adOrders=ad_orders,
                roi=round(sales / spend, 2) if spend else None, impressions=1000, menuVisits=50,
                adOrdersPct=round(ad_orders * 100 / total_orders, 2) if total_orders else None,
                deliveryPct=delivery, totalSalesPaise=total_orders * 30000, totalOrders=total_orders,
                productIds="1,2", definition="ads_portal_attributed", source="zomato_ads_portal")


# The window asks for 4 days; the portal only offered 3 (the last is not out yet), so 2026-03-05 has no row.
write("zomato-ads-daily.json", "ads_daily", "zomato", "Z-TEST-0001", "2026-03-02", "2026-03-06", "day", [
    ads_day("2026-03-02", 100000, 150000, 3, 20, 116.0),
    ads_day("2026-03-03", 100000, 50000, 1, 25, 98.5),
    ads_day("2026-03-04", 0, 0, 0, 18, 0.0),
])


def item(date, name, qty, price, orders, rating):
    return dict(platform="zomato", date=date, itemName=name, category="Sample Rolls", subcategory="Veg",
                qtySold=qty, unitPricePaise=price, ordersWithItem=orders,
                qtyPerOrder=round(qty / orders, 2) if orders else None, itemRating=rating,
                source="zomato_item_sales_report")


# 2026-03-04 sold nothing (no rows: a real zero). The roll is renamed to a wrap on 2026-03-03.
# A 0.0 rating means no rating that day.
write("zomato-items-daily.json", "items_daily", "zomato", "Z-TEST-0001", "2026-03-02", "2026-03-05", "day", [
    item("2026-03-02", "Sample Paneer Roll", 4, 15000, 3, 4.5),
    item("2026-03-02", "Sample Masala Fries", 2, 9000, 2, 0.0),
    item("2026-03-03", "Sample Paneer Wrap", 3, 16000, 3, None),
    item("2026-03-03", "Sample Masala Fries", 6, 10000, 4, 4.0),
])


def est(channel, orders, net):
    return dict(platform="swiggy", asOf="2026-03-04", channel=channel, payoutId="0", weekStart="2026-03-03",
                weekEnd="2026-03-09", weekEndInclusive=True, expectedPayoutDate="2026-03-12", orders=orders,
                unresolvedOrders=0, netPayoutPaise=net, status="Pending", statusMessage="Expected by 2026-03-12",
                isEstimate=True, source="swiggy_payout_details")


# A snapshot of one day: periodEnd is asOf + 1 (exclusive). Channel "all" is the portal's own total of the others.
write("swiggy-payout-estimate.json", "payout_estimate", "swiggy", "S-TEST-0001", "2026-03-04", "2026-03-05", "snapshot", [
    est("all", 10, 400000),
    est("swiggy", 9, 380000),
    est("toing", 1, 20000),
])


def s_day(date, channel, orders, subtotal, restaurant_discount):
    return dict(platform="swiggy", date=date, channel=channel, offerKey="9001", campaignId="9001",
                ordersDelivered=orders, ordersAll=orders, itemTotalDeliveredPaise=subtotal,
                restaurantDiscountPaise=restaurant_discount)


# Shape of a real weekly (Sun-Sat) annexure and the month annexure that lists the same orders: one order is
# TRAIN_ORDER in the weekly file and relabelled swiggy in the later monthly file. 2026-03-15 is only in the month.
write("swiggy-offers-daily-weekly.json", "offers_daily", "swiggy", "S-TEST-0001", "2026-03-01", "2026-03-08", "day", [
    s_day("2026-03-02", "swiggy", 5, 50000, 5000),
    s_day("2026-03-02", "train_order", 1, 10000, 1000),
    s_day("2026-03-03", "toing", 2, 20000, 2000),
])
write("swiggy-offers-daily-monthly.json", "offers_daily", "swiggy", "S-TEST-0001", "2026-03-01", "2026-04-01", "day", [
    s_day("2026-03-02", "swiggy", 6, 60000, 6000),
    s_day("2026-03-03", "toing", 2, 20000, 2000),
    s_day("2026-03-15", "swiggy", 3, 30000, 3000),
])
