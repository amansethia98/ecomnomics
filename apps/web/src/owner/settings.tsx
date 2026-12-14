import { useLingui } from "@lingui/react/macro";
import type { ConnectionStatus, OwnerProfile } from "@rakazo/contracts";
import { GSTIN_SHAPE_MESSAGE, isGstinShape, normaliseGstin } from "@rakazo/contracts";
import { Button, Input, SectionHeading } from "@rakazo/ui-web";
import { useEffect, useId, useState } from "react";
import { StatusPill } from "./marks";

export interface ProfileDraft {
  ownerName: string;
  locale: "en" | "hi";
  restaurantName: string;
  /** gstin: the outlet's own; blank means the restaurant's GSTIN (from Licences) applies. */
  outlets: { id: string; name: string; city: string; gstin: string }[];
}

/** A GSTIN box is fine when blank or the 15-character shape (spaces and case don't matter). */
export function gstinError(value: string): string | null {
  const gstin = normaliseGstin(value);
  return gstin === null || isGstinShape(gstin) ? null : GSTIN_SHAPE_MESSAGE;
}

export function draftFromProfile(profile: OwnerProfile): ProfileDraft {
  return {
    ownerName: profile.owner.name,
    locale: profile.owner.locale === "hi" ? "hi" : "en",
    restaurantName: profile.restaurant.name,
    outlets: profile.outlets.map((outlet) => ({
      id: outlet.id,
      name: outlet.name,
      city: outlet.city,
      gstin: outlet.gstin ?? "",
    })),
  };
}

function sameDraft(a: ProfileDraft, b: ProfileDraft): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

export function SettingsProfile({
  profile,
  saving,
  onSave,
  onDirty,
}: {
  profile: OwnerProfile;
  saving: boolean;
  onSave: (draft: ProfileDraft) => void;
  onDirty?: (dirty: boolean) => void;
}) {
  const { t } = useLingui();
  const nameId = useId();
  const emailId = useId();
  const languageId = useId();
  const restaurantId = useId();
  const cityId = useId();
  const saved = draftFromProfile(profile);
  const [draft, setDraft] = useState(saved);
  const [seen, setSeen] = useState(profile);
  if (seen !== profile) {
    setSeen(profile);
    setDraft(draftFromProfile(profile));
  }
  const city = draft.outlets.every((outlet) => outlet.city === draft.outlets[0]?.city)
    ? (draft.outlets[0]?.city ?? "")
    : "";
  const setCity = (next: string) => {
    setDraft({
      ...draft,
      outlets: draft.outlets.map((outlet) => ({ ...outlet, city: next })),
    });
  };
  const dirty = !sameDraft(draft, saved);
  const badGstin = draft.outlets.some((outlet) => gstinError(outlet.gstin) !== null);
  const setGstin = (id: string, gstin: string) => {
    setDraft({
      ...draft,
      outlets: draft.outlets.map((outlet) => (outlet.id === id ? { ...outlet, gstin } : outlet)),
    });
  };
  const restaurantGstin = profile.restaurantGstin ?? null;
  // Staff can look at the profile; only an owner can change it (the server says no to staff too).
  const editable = profile.canEdit !== false;
  useEffect(() => {
    onDirty?.(dirty);
  }, [dirty, onDirty]);
  return (
    <form
      className="mx-auto flex max-w-3xl flex-col gap-8"
      onSubmit={(event) => {
        event.preventDefault();
        if (!editable || !dirty || badGstin) return;
        onSave({
          ...draft,
          outlets: draft.outlets.map((outlet) => ({
            ...outlet,
            gstin: normaliseGstin(outlet.gstin) ?? "",
          })),
        });
      }}
    >
      {editable ? null : (
        <p className="text-body-sm text-muted-foreground" data-testid="profile-read-only">
          {t`You can look at these details. Only an owner can change them.`}
        </p>
      )}
      <section className="flex flex-col gap-4">
        <SectionHeading as="h2" variant="label">
          {t`You`}
        </SectionHeading>
        <div className="grid gap-4 sm:grid-cols-2">
          <label className="flex flex-col gap-1.5 text-body-sm" htmlFor={nameId}>
            {t`Name`}
            <Input
              id={nameId}
              value={draft.ownerName}
              disabled={saving || !editable}
              onChange={(event) => setDraft({ ...draft, ownerName: event.target.value })}
            />
          </label>
          <label className="flex flex-col gap-1.5 text-body-sm" htmlFor={emailId}>
            {t`Email`}
            <Input id={emailId} value={profile.owner.email} readOnly />
          </label>
          <label className="flex flex-col gap-1.5 text-body-sm" htmlFor={languageId}>
            {t`Language`}
            <select
              id={languageId}
              className="h-8 rounded-lg border border-input bg-background px-2 disabled:cursor-not-allowed disabled:bg-input/50 disabled:opacity-50"
              value={draft.locale}
              disabled={saving || !editable}
              onChange={(event) =>
                setDraft({ ...draft, locale: event.target.value === "hi" ? "hi" : "en" })
              }
            >
              <option value="en">{t`English`}</option>
              <option value="hi">{t`Hindi`}</option>
            </select>
          </label>
        </div>
      </section>

      <section className="flex flex-col gap-4">
        <SectionHeading as="h2" variant="label">
          {t`Restaurant`}
        </SectionHeading>
        <label className="flex max-w-md flex-col gap-1.5 text-body-sm" htmlFor={restaurantId}>
          {t`Restaurant name`}
          <Input
            id={restaurantId}
            value={draft.restaurantName}
            disabled={saving || !editable}
            onChange={(event) => setDraft({ ...draft, restaurantName: event.target.value })}
          />
        </label>
        <label className="flex max-w-md flex-col gap-1.5 text-body-sm" htmlFor={cityId}>
          {t`City`}
          <Input
            id={cityId}
            value={city}
            disabled={saving || !editable}
            onChange={(event) => setCity(event.target.value)}
          />
        </label>
      </section>

      <section className="flex flex-col gap-2">
        <SectionHeading as="h2" variant="label">
          {t`Outlets`}
        </SectionHeading>
        <ul className="divide-y divide-border">
          {profile.outlets.map((outlet) => {
            const row = draft.outlets.find((item) => item.id === outlet.id);
            return (
              <li key={outlet.id} className="flex flex-col gap-3 py-4">
                <p className="font-medium">{row?.name ?? outlet.name}</p>
                <p className="text-body-sm text-muted-foreground">
                  {t`Names come from Zomato and Swiggy.`}
                </p>
                <GstinBox
                  outletId={outlet.id}
                  value={row?.gstin ?? ""}
                  fallback={restaurantGstin}
                  readOnly={!editable}
                  onChange={(next) => setGstin(outlet.id, next)}
                />
                <div className="flex flex-wrap gap-2">
                  {outlet.connections.map((connection) => (
                    <ConnectionMark
                      key={connection.platform}
                      platform={connection.platform}
                      status={connection.status}
                    />
                  ))}
                </div>
              </li>
            );
          })}
        </ul>
        <p className="text-body-sm text-muted-foreground">
          {t`A login problem is handled by your Ecomnomics contact. We never ask for a Zomato or Swiggy password.`}
        </p>
      </section>

      {dirty ? (
        <div className="flex justify-end gap-2">
          <Button type="button" variant="outline" disabled={saving} onClick={() => setDraft(saved)}>
            {t`Cancel`}
          </Button>
          <Button type="submit" disabled={saving || badGstin}>
            {t`Save changes`}
          </Button>
        </div>
      ) : null}
    </form>
  );
}

/**
 * The outlet's GSTIN (GST is filed per GSTIN). Blank uses the restaurant's GSTIN from Licences,
 * which is shown as the fallback. Only the shape is checked; nothing is looked up.
 */
function GstinBox({
  outletId,
  value,
  fallback,
  readOnly,
  onChange,
}: {
  outletId: string;
  value: string;
  fallback: string | null;
  readOnly: boolean;
  onChange: (value: string) => void;
}) {
  const { t } = useLingui();
  const id = useId();
  const hintId = useId();
  const error = gstinError(value);
  return (
    <div className="flex max-w-md flex-col gap-1.5 text-body-sm" data-testid={`gstin-${outletId}`}>
      <label htmlFor={id}>{t`GSTIN`}</label>
      <Input
        id={id}
        value={value}
        maxLength={20}
        autoCapitalize="characters"
        spellCheck={false}
        readOnly={readOnly}
        disabled={readOnly}
        placeholder={fallback ?? t`15 letters and numbers`}
        aria-invalid={error ? true : undefined}
        aria-describedby={hintId}
        onChange={(event) => onChange(event.target.value)}
      />
      <p id={hintId} className={error ? "text-destructive" : "text-muted-foreground"}>
        {error
          ? error
          : normaliseGstin(value)
            ? t`This outlet's own GSTIN. Shown on the Accounting Summary.`
            : fallback
              ? t`Blank: the restaurant's GSTIN ${fallback} (from Licences) is used.`
              : t`Blank: not added yet. The Accounting Summary shows "GSTIN not added".`}
      </p>
    </div>
  );
}

function ConnectionMark({
  platform,
  status,
}: {
  platform: "zomato" | "swiggy";
  status: ConnectionStatus;
}) {
  const { t } = useLingui();
  const label =
    platform === "zomato"
      ? status === "connected"
        ? t`Zomato connected`
        : status === "login_needs_attention"
          ? t`Zomato login needs attention`
          : status === "not_updated"
            ? t`Zomato not updated`
            : t`Zomato not connected`
      : status === "connected"
        ? t`Swiggy connected`
        : status === "login_needs_attention"
          ? t`Swiggy login needs attention`
          : status === "not_updated"
            ? t`Swiggy not updated`
            : t`Swiggy not connected`;
  if (status === "connected") return <StatusPill kind="good" label={label} />;
  if (status === "login_needs_attention") return <StatusPill kind="watch" label={label} />;
  return <span className="text-body-sm text-muted-foreground">{label}</span>;
}
