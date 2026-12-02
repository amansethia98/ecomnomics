import { describe, expect, it } from "vitest";
import type { OutletLinkSignals } from "./outlet-link-suggest.js";
import {
  DISTANCE_AGREE_METERS,
  judgeSignals,
  normalizeFssai,
  normalizePhone,
  normalizePincode,
  suggestOutletLinks,
} from "./outlet-link-suggest.js";

// Made-up business identifiers only. Never real FSSAI or phone numbers.
const FSSAI_A = "1999-0000-0000-01";
const FSSAI_B = "1999-0000-0000-02";
const FSSAI_A_DIGITS = "1999" + "0000" + "0000" + "01";
const PIN_A = "411001";
const PHONE_A = "4400010001";

const here = { latitude: 18.52, longitude: 73.85 };
const nearby = { latitude: 18.5215, longitude: 73.85 }; // ~167 m north
const far = { latitude: 18.53, longitude: 73.85 }; // ~1.1 km north

function zomato(partial: Partial<OutletLinkSignals> & Pick<OutletLinkSignals, "platformId">) {
  return partial;
}
function swiggy(partial: Partial<OutletLinkSignals> & Pick<OutletLinkSignals, "platformId">) {
  return partial;
}

describe("outlet link suggest (hard signals)", () => {
  it("normalises FSSAI, pincode and phone", () => {
    expect(normalizeFssai("1999-0000-0000-01")).toBe(FSSAI_A_DIGITS);
    expect(normalizePincode("411 001")).toBe(PIN_A);
    expect(normalizePincode("41100")).toBeNull();
    expect(normalizePhone("+91 44000 10001")).toBe(PHONE_A);
    expect(normalizePhone("123")).toBeNull();
  });

  it("T5a: suggests when area names differ but FSSAI and pincode agree, one candidate", () => {
    const suggestions = suggestOutletLinks(
      [
        zomato({
          platformId: "z-1",
          name: "Kitchen West",
          area: "West Market",
          fssai: FSSAI_A,
          pincode: PIN_A,
        }),
      ],
      [
        swiggy({
          platformId: "s-1",
          name: "Kitchen East Gate",
          area: "East Gate",
          fssai: FSSAI_A,
          pincode: PIN_A,
        }),
      ],
    );
    expect(suggestions).toEqual([
      {
        zomatoPlatformId: "z-1",
        swiggyPlatformId: "s-1",
        agreed: ["fssai", "pincode"],
        evidence: { fssai: FSSAI_A_DIGITS, pincode: PIN_A },
      },
    ]);
  });

  it("T5b: suggests nothing when two same-brand outlets share a pincode, have different FSSAI, and the other side has no FSSAI", () => {
    expect(
      suggestOutletLinks(
        [
          zomato({
            platformId: "z-park-1",
            name: "Kitchen Park",
            area: "Park",
            fssai: FSSAI_A,
            pincode: PIN_A,
          }),
          zomato({
            platformId: "z-park-2",
            name: "Kitchen Park",
            area: "Park",
            fssai: FSSAI_B,
            pincode: PIN_A,
          }),
        ],
        [
          swiggy({ platformId: "s-1", name: "Kitchen Park", area: "Park", pincode: PIN_A }),
          swiggy({ platformId: "s-2", name: "Kitchen Park", area: "Park", pincode: PIN_A }),
        ],
      ),
    ).toEqual([]);
  });

  it("does not collapse two FSSAI-distinct outlets into one place; only the matching twin is suggested", () => {
    const suggestions = suggestOutletLinks(
      [
        zomato({
          platformId: "z-park-1",
          name: "Kitchen Park",
          area: "Park",
          fssai: FSSAI_A,
          pincode: PIN_A,
          ...here,
        }),
        zomato({
          platformId: "z-park-2",
          name: "Kitchen Park",
          area: "Park",
          fssai: FSSAI_B,
          pincode: PIN_A,
          ...nearby,
        }),
      ],
      [
        swiggy({
          platformId: "s-park-1",
          name: "Kitchen Park",
          area: "Park",
          fssai: FSSAI_A,
          pincode: PIN_A,
          ...here,
        }),
        swiggy({
          platformId: "s-park-2",
          name: "Kitchen Park",
          area: "Park",
          fssai: FSSAI_B,
          pincode: PIN_A,
          ...nearby,
        }),
      ],
    );
    expect(suggestions).toEqual([
      expect.objectContaining({ zomatoPlatformId: "z-park-1", swiggyPlatformId: "s-park-1" }),
      expect.objectContaining({ zomatoPlatformId: "z-park-2", swiggyPlatformId: "s-park-2" }),
    ]);
    const cross = suggestOutletLinks(
      [
        zomato({
          platformId: "z-park-1",
          name: "Kitchen Park",
          area: "Park",
          fssai: FSSAI_A,
          pincode: PIN_A,
          ...here,
        }),
        zomato({
          platformId: "z-park-2",
          name: "Kitchen Park",
          area: "Park",
          fssai: FSSAI_B,
          pincode: PIN_A,
          ...nearby,
        }),
      ],
      [
        swiggy({
          platformId: "s-only",
          name: "Kitchen Park",
          area: "Park",
          fssai: FSSAI_B,
          pincode: PIN_A,
          ...nearby,
        }),
      ],
    );
    // z-park-1 is vetoed (FSSAI disagrees). z-park-2 agrees on FSSAI+pincode.
    // Only the matching twin is suggested; the same-pincode neighbour is not.
    expect(cross).toEqual([
      expect.objectContaining({ zomatoPlatformId: "z-park-2", swiggyPlatformId: "s-only" }),
    ]);
  });

  it("T5b veto: a disagreeing FSSAI blocks a suggestion even when pincode and distance agree", () => {
    const { judgements, vetoedByFssai } = judgeSignals(
      zomato({ platformId: "z-1", fssai: FSSAI_A, pincode: PIN_A, ...here }),
      swiggy({ platformId: "s-1", fssai: FSSAI_B, pincode: PIN_A, ...nearby }),
    );
    expect(vetoedByFssai).toBe(true);
    expect(judgements.pincode).toBe("agree");
    expect(judgements.distance).toBe("agree");
    expect(
      suggestOutletLinks(
        [zomato({ platformId: "z-1", fssai: FSSAI_A, pincode: PIN_A, ...here })],
        [swiggy({ platformId: "s-1", fssai: FSSAI_B, pincode: PIN_A, ...nearby })],
      ),
    ).toEqual([]);
  });

  it("T5c: suggests nothing when only one hard signal can be compared", () => {
    expect(
      suggestOutletLinks(
        [zomato({ platformId: "z-1", name: "Kitchen West", area: "West", pincode: PIN_A })],
        [swiggy({ platformId: "s-1", name: "Kitchen East", area: "East", pincode: PIN_A })],
      ),
    ).toEqual([]);
  });

  it("T5c: a missing FSSAI is not a veto; two other agreeing signals still suggest", () => {
    const suggestions = suggestOutletLinks(
      [zomato({ platformId: "z-1", pincode: PIN_A, phone: PHONE_A, fssai: null })],
      [swiggy({ platformId: "s-1", pincode: PIN_A, phone: `+91 ${PHONE_A}` })],
    );
    expect(suggestions).toEqual([
      expect.objectContaining({
        zomatoPlatformId: "z-1",
        swiggyPlatformId: "s-1",
        agreed: ["pincode", "phone"],
      }),
    ]);
  });

  it("T5d: suggests nothing when two candidates each have at least two agreeing signals", () => {
    expect(
      suggestOutletLinks(
        [zomato({ platformId: "z-1", pincode: PIN_A, phone: PHONE_A })],
        [
          swiggy({ platformId: "s-1", pincode: PIN_A, phone: PHONE_A, area: "West" }),
          swiggy({ platformId: "s-2", pincode: PIN_A, phone: PHONE_A, area: "East" }),
        ],
      ),
    ).toEqual([]);
  });

  it("does not use name or area as a hard signal, including as a tiebreak that would pick one of two candidates", () => {
    expect(
      suggestOutletLinks(
        [
          zomato({
            platformId: "z-1",
            name: "Kitchen West",
            area: "West",
            pincode: PIN_A,
            phone: PHONE_A,
          }),
        ],
        [
          swiggy({
            platformId: "s-1",
            name: "Kitchen West",
            area: "West",
            pincode: PIN_A,
            phone: PHONE_A,
          }),
          swiggy({
            platformId: "s-2",
            name: "Other",
            area: "East",
            pincode: PIN_A,
            phone: PHONE_A,
          }),
        ],
      ),
    ).toEqual([]);
  });

  it("treats a missing field as neither agree nor disagree", () => {
    const { judgements, vetoedByFssai } = judgeSignals(
      zomato({ platformId: "z-1", fssai: FSSAI_A, pincode: PIN_A }),
      swiggy({ platformId: "s-1", pincode: PIN_A }),
    );
    expect(vetoedByFssai).toBe(false);
    expect(judgements.fssai).toBe("missing");
    expect(judgements.phone).toBe("missing");
    expect(judgements.distance).toBe("missing");
    expect(judgements.pincode).toBe("agree");
  });

  it(`treats points within ${DISTANCE_AGREE_METERS} m as agreeing, and farther points as disagreeing`, () => {
    expect(
      judgeSignals({ platformId: "z", ...here }, { platformId: "s", ...nearby }).judgements
        .distance,
    ).toBe("agree");
    expect(
      judgeSignals({ platformId: "z", ...here }, { platformId: "s", ...far }).judgements.distance,
    ).toBe("disagree");
  });
});
