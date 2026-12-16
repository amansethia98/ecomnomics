// @vitest-environment jsdom
import type { OwnerProfile } from "@rakazo/contracts";
import type { ReactNode } from "react";
import { act } from "react";
import type { Root } from "react-dom/client";
import { createRoot } from "react-dom/client";
import { MemoryRouter } from "react-router-dom";
import { afterEach, expect, it, vi } from "vitest";

const linguiT = (msg: unknown, ...values: unknown[]) => {
  if (typeof msg === "string") return msg;
  if (msg && typeof msg === "object" && "message" in (msg as object)) {
    let text = String((msg as { message: string }).message);
    const vars = (msg as { values?: Record<string, unknown> }).values;
    if (vars) {
      for (const [key, value] of Object.entries(vars)) {
        text = text.replace(`{${key}}`, String(value));
      }
    }
    return text;
  }
  if (msg && typeof (msg as TemplateStringsArray).reduce === "function") {
    return (msg as TemplateStringsArray).reduce(
      (text, part, index) => text + (index ? String(values[index - 1]) : "") + part,
      "",
    );
  }
  return String(msg ?? "");
};
vi.mock("@lingui/react/macro", () => ({
  useLingui: () => ({ t: linguiT, _: linguiT }),
}));
vi.mock("@lingui/react", () => ({
  useLingui: () => ({ t: linguiT, _: linguiT }),
}));

import { OWNER_SCREENS, OwnerFrame } from "./frame";
import { SettingsProfile } from "./settings";

const profile: OwnerProfile = {
  restaurant: { id: "r1", name: "Kesar Kitchen", timezone: "Asia/Kolkata" },
  owner: { name: "Ravi Kumar", email: "owner@example.com", locale: "en" },
  outlets: [
    {
      id: "o1",
      name: "Indiranagar",
      city: "Bengaluru",
      connections: [
        { platform: "zomato", status: "connected" },
        { platform: "swiggy", status: "login_needs_attention" },
      ],
    },
    {
      id: "o2",
      name: "Koramangala",
      city: "Bengaluru",
      connections: [
        { platform: "zomato", status: "connected" },
        { platform: "swiggy", status: "not_connected" },
      ],
    },
  ],
};

const view = {
  range: "7d" as const,
  platform: "both" as const,
  outlet: "all",
  from: "2026-11-09",
  to: "2026-11-16",
};

let root: Root | null = null;

function render(node: ReactNode) {
  const host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  act(() => {
    root?.render(<MemoryRouter>{node}</MemoryRouter>);
  });
  return host;
}

afterEach(() => {
  act(() => root?.unmount());
  root = null;
  document.body.replaceChildren();
});

it("lists the owner screens with a Metrics group", () => {
  expect(OWNER_SCREENS.map((screen) => screen.id)).toEqual([
    "home",
    "overview",
    "topline",
    "payouts",
    "ads",
    "discounts",
    "charges",
    "refunds",
    "pnl",
    "accounting",
    "compare",
    "customers",
    "ads-offers",
    "kitchen",
    "outlets",
    "payments",
    "bots",
    "settings",
  ]);
  const host = render(
    <OwnerFrame
      restaurantId="r1"
      profile={profile}
      screen="home"
      view={view}
      today="2026-11-15"
      onView={() => undefined}
      confirmLeave={() => true}
    >
      <p>Coming soon</p>
    </OwnerFrame>,
  );
  expect(host.textContent).toContain("Ecomnomics");
  expect(host.textContent).toContain("Metrics");
  expect(host.textContent).toContain("Customers & funnel");
  expect(host.textContent).toContain("Ads & offers");
  expect(host.textContent).toContain("Outlets");
  expect(host.textContent).not.toContain("Soon");
  expect(host.textContent).toContain("All outlets");
  expect(host.querySelector("select")?.textContent).toContain("Indiranagar");
  expect(host.querySelector("[data-testid='owner-more']")?.textContent).toContain("•••");
  expect(host.querySelector("[data-testid='owner-more']")?.textContent).toContain("More");
});

it("hides the outlet picker when the restaurant has one outlet", () => {
  const host = render(
    <OwnerFrame
      restaurantId="r1"
      profile={{ ...profile, outlets: profile.outlets.slice(0, 1) }}
      screen="home"
      view={view}
      today="2026-11-15"
      onView={() => undefined}
      confirmLeave={() => true}
    >
      <p>Home</p>
    </OwnerFrame>,
  );
  expect(host.querySelector("select")).toBeNull();
  expect(host.querySelector("aside")?.textContent).not.toContain("Outlets");
});

it("shows the outlet picker when the restaurant has three outlets", () => {
  const third = profile.outlets[0];
  if (!third) throw new Error("fixture");
  const host = render(
    <OwnerFrame
      restaurantId="r1"
      profile={{
        ...profile,
        outlets: [...profile.outlets, { ...third, id: "o3", name: "HSR" }],
      }}
      screen="home"
      view={view}
      today="2026-11-15"
      onView={() => undefined}
      confirmLeave={() => true}
    >
      <p>Home</p>
    </OwnerFrame>,
  );
  expect(host.querySelector("select")?.textContent).toContain("HSR");
});

it("hides the range on settings and the outlet list when there is one outlet", () => {
  const host = render(
    <OwnerFrame
      restaurantId="r1"
      profile={{ ...profile, outlets: profile.outlets.slice(0, 1) }}
      screen="settings"
      view={view}
      today="2026-11-15"
      onView={() => undefined}
      confirmLeave={() => true}
    >
      <SettingsProfile
        profile={{ ...profile, outlets: profile.outlets.slice(0, 1) }}
        saving={false}
        onSave={() => undefined}
      />
    </OwnerFrame>,
  );
  expect(host.textContent).not.toContain("7D");
  expect(host.querySelector("select")?.getAttribute("aria-label")).not.toBe("Outlet");
  expect(host.textContent).toContain("Zomato connected");
  expect(host.textContent).toContain("Swiggy login needs attention");
  expect(host.textContent).toContain("We never ask for a Zomato or Swiggy password.");
  expect(host.textContent).toContain("Names come from Zomato and Swiggy.");
  const labels = [...host.querySelectorAll("label")].map((item) => item.textContent ?? "");
  const restaurant = labels.findIndex((label) => label.includes("Restaurant name"));
  const city = labels.findIndex((label) => label.startsWith("City"));
  expect(restaurant).toBeGreaterThanOrEqual(0);
  expect(city).toBeGreaterThan(restaurant);
  expect(host.textContent).not.toContain("Save changes");
});

it("hides the platform toggle when only one app is connected", () => {
  const first = profile.outlets[0];
  if (!first) throw new Error("fixture");
  const one: OwnerProfile = {
    ...profile,
    outlets: [
      {
        ...first,
        connections: [
          { platform: "zomato", status: "connected" },
          { platform: "swiggy", status: "not_connected" },
        ],
      },
    ],
  };
  const host = render(
    <OwnerFrame
      restaurantId="r1"
      profile={one}
      screen="home"
      view={view}
      today="2026-11-15"
      onView={() => undefined}
      confirmLeave={() => true}
    >
      <p>Coming soon</p>
    </OwnerFrame>,
  );
  expect(host.textContent).not.toContain("Both");
});

it("opens a calendar for Custom and leaves the current range in place", () => {
  const onView = vi.fn();
  const host = render(
    <OwnerFrame
      restaurantId="r1"
      profile={profile}
      screen="home"
      view={{ ...view, range: "12w", from: "2026-08-24", to: "2026-11-16" }}
      today="2026-11-15"
      onView={onView}
      confirmLeave={() => true}
    >
      <p>Home</p>
    </OwnerFrame>,
  );
  const custom = [...host.querySelectorAll("button")].find((item) => item.textContent === "Custom");
  act(() => {
    custom?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
  });
  expect(onView).not.toHaveBeenCalled();
  expect(document.body.textContent).toContain("Last 14 days");
  expect(document.querySelector("[data-testid='range-end']")?.textContent).toBe("To Sun 8 Nov");
  expect(document.body.textContent).not.toContain("To Sun 15 Nov");
});

it("prefills Custom with the open range's last day", () => {
  const host = render(
    <OwnerFrame
      restaurantId="r1"
      profile={profile}
      screen="topline"
      view={{ ...view, range: "4w", from: "2026-10-26", to: "2026-11-23" }}
      today="2026-11-22"
      onView={() => undefined}
      confirmLeave={() => true}
    >
      <p>Dashboard</p>
    </OwnerFrame>,
  );
  const custom = [...host.querySelectorAll("button")].find((item) => item.textContent === "Custom");
  act(() => {
    custom?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
  });
  expect(document.querySelector("[data-testid='range-end']")?.textContent).toBe("To Sun 15 Nov");
  expect(document.body.textContent).not.toContain("To Sun 22 Nov");
});

it("closes More after a screen is chosen", async () => {
  const host = render(
    <OwnerFrame
      restaurantId="r1"
      profile={profile}
      screen="home"
      view={view}
      today="2026-11-15"
      onView={() => undefined}
      confirmLeave={() => true}
    >
      <p>Home</p>
    </OwnerFrame>,
  );
  const more = host.querySelector("[data-testid='owner-more']");
  act(() => {
    more?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
  });
  const discounts = [...host.querySelectorAll("button")].find(
    (item) => item.textContent === "Discounts",
  );
  expect(discounts).toBeTruthy();
  await act(async () => {
    discounts?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    await Promise.resolve();
  });
  expect(
    [...host.querySelectorAll("button")].some((item) => item.textContent === "Discounts"),
  ).toBe(false);
});

it("keeps every phone tab inside the bar", () => {
  const host = render(
    <OwnerFrame
      restaurantId="r1"
      profile={profile}
      screen="topline"
      view={view}
      today="2026-11-15"
      onView={() => undefined}
      confirmLeave={() => true}
    >
      <p>Dashboard</p>
    </OwnerFrame>,
  );
  const bar = host.querySelector(".owner-tabbar");
  expect(bar).not.toBeNull();
  const items = [...(bar?.children ?? [])];
  expect(items.length).toBe(5);
  for (const item of items) expect(item.className).toContain("min-w-0");
});

it("sends Exit on a read-only visit back to the admin panel", () => {
  const host = render(
    <OwnerFrame
      restaurantId="r1"
      profile={profile}
      screen="home"
      view={view}
      today="2026-11-15"
      onView={() => undefined}
      confirmLeave={() => true}
      readOnly
    >
      <p>Home</p>
    </OwnerFrame>,
  );
  const exit = [...host.querySelectorAll("a")].find((item) => item.textContent === "Exit");
  expect(exit).toBeTruthy();
  expect(exit?.getAttribute("href")).toBe("/platform-admin");
});

it("draws no top bar or sidebar of its own when the screen brings the approved page", () => {
  const host = render(
    <OwnerFrame
      restaurantId="r1"
      profile={profile}
      screen="overview"
      view={view}
      today="2026-11-16"
      onView={() => {}}
      confirmLeave={() => true}
      bare
    >
      <main data-testid="approved-page">page</main>
    </OwnerFrame>,
  );
  expect(host.querySelector("aside")).toBeNull();
  expect(host.querySelector("header")).toBeNull();
  expect(host.querySelector("select")).toBeNull();
  expect(host.querySelectorAll("main")).toHaveLength(1);
  // The phone tab bar stays, with room under the page for it.
  expect(host.querySelector(".owner-tabbar")).not.toBeNull();
});

it("leaves the old Ads & offers placeholder out of the phone More menu", () => {
  for (const bare of [false, true]) {
    const host = render(
      <OwnerFrame
        restaurantId="r1"
        profile={profile}
        screen={bare ? "ads" : "home"}
        view={view}
        today="2026-11-16"
        onView={() => undefined}
        confirmLeave={() => true}
        bare={bare}
      >
        <p>Page</p>
      </OwnerFrame>,
    );
    const more = host.querySelector("[data-testid='owner-more']");
    act(() => {
      more?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });
    const items = [...host.querySelectorAll("button")].map((item) => item.textContent);
    expect(items).toContain("Discounts");
    expect(items).toContain("Advertisements");
    expect(items).not.toContain("Ads & offers");
    act(() => root?.unmount());
    root = null;
    document.body.replaceChildren();
  }
});

it("shows each outlet's GSTIN box: editable for an owner, read only for staff", () => {
  const withGstin: OwnerProfile = {
    ...profile,
    outlets: profile.outlets.slice(0, 1).map((outlet) => ({ ...outlet, gstin: "22AAAAA0000A1Z5" })),
    restaurantGstin: null,
  };
  const owner = render(
    <SettingsProfile
      profile={{ ...withGstin, canEdit: true }}
      saving={false}
      onSave={() => undefined}
    />,
  );
  const ownerBox = owner.querySelector<HTMLInputElement>('[data-testid^="gstin-"] input');
  expect(ownerBox?.value).toBe("22AAAAA0000A1Z5");
  expect(ownerBox?.readOnly).toBe(false);
  expect(owner.querySelector('[data-testid="profile-read-only"]')).toBeNull();
  const staff = render(
    <SettingsProfile
      profile={{ ...withGstin, canEdit: false }}
      saving={false}
      onSave={() => undefined}
    />,
  );
  const staffBox = staff.querySelector<HTMLInputElement>('[data-testid^="gstin-"] input');
  expect(staffBox?.value).toBe("22AAAAA0000A1Z5");
  expect(staffBox?.readOnly).toBe(true);
  expect(staff.querySelector('[data-testid="profile-read-only"]')).not.toBeNull();
});

it("phone tabs are four live pages, and More lists the other live pages and no unbuilt one", () => {
  const host = render(
    <OwnerFrame
      restaurantId="r1"
      profile={profile}
      screen="overview"
      view={view}
      today="2026-11-16"
      onView={() => undefined}
      confirmLeave={() => true}
      bare
    >
      <p>Page</p>
    </OwnerFrame>,
  );
  const tabs = [...host.querySelectorAll(".owner-tabbar a")].map((item) => item.textContent);
  expect(tabs).toEqual(["Overview", "Payouts", "P&L", "Charges"]);
  const hrefs = [...host.querySelectorAll(".owner-tabbar a")].map((item) =>
    item.getAttribute("href"),
  );
  expect(hrefs.every((href) => !/\/(home|payments|bots)/.test(href ?? ""))).toBe(true);
  act(() => {
    (host.querySelector("[data-testid='owner-more']") as HTMLElement).click();
  });
  const more = [...host.querySelectorAll(".owner-tabbar button")].map((item) => item.textContent);
  for (const live of [
    "Topline",
    "Advertisements",
    "Discounts",
    "Refunds",
    "Accounting Summary",
    "Compare",
  ]) {
    expect(more).toContain(live);
  }
  for (const unbuilt of ["Customers", "Kitchen", "Payments", "Bots", "Home"]) {
    expect(more).not.toContain(unbuilt);
  }
});

it("the sidebar shows unbuilt pages as grey Coming soon text, not as links", () => {
  const host = render(
    <OwnerFrame
      restaurantId="r1"
      profile={profile}
      screen="home"
      view={view}
      today="2026-11-16"
      onView={() => undefined}
      confirmLeave={() => true}
    >
      <p>Home</p>
    </OwnerFrame>,
  );
  const soon = [...host.querySelectorAll("aside [data-soon='true']")];
  expect(soon.length).toBeGreaterThan(0);
  for (const item of soon) {
    expect(item.tagName).toBe("DIV");
    expect(item.textContent).toContain("Coming soon");
  }
  const links = [...host.querySelectorAll("aside a")].map((item) => item.textContent ?? "");
  for (const name of ["Customers", "Kitchen", "Payments", "Bots"]) {
    expect(links.some((label) => label.includes(name))).toBe(false);
  }
});
