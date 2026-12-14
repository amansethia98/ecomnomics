import type { OwnerCostChange, OwnerCostsData, PnlInputKey } from "@rakazo/contracts";
import {
  addMonths,
  COST_INPUTS,
  costMonthChoices,
  costSoftQuestions,
  dayLabel,
  daysInMonthOf,
  monthLabel,
  monthName,
  parseCostText,
  pctText,
  perDayRupees,
  typedCostText,
} from "@rakazo/contracts";
import type { CSSProperties, ReactNode } from "react";
import { useEffect, useMemo, useRef, useState } from "react";
import { Link } from "react-router-dom";
import type { OutletPickerSelection } from "../blocks/outlet-picker";
import { OutletPicker } from "../blocks/outlet-picker";
import { OwnerPageHeader } from "../blocks/page-header";
import { loadsPreviewPage } from "../blocks/preview-link";
import { useDiscardGuard } from "../discard-guard";
import { InfoTooltip } from "../overview/info-tooltip";
import type { OverviewSidebarLinks } from "../overview/overview-screen";
import { OverviewSidebar } from "../overview/overview-screen";
import type { CostDraft, CostRowView } from "./costs-model";
import {
  buildRowView,
  COST_TEXT,
  COSTS_INFO,
  draftChanges,
  draftRows,
  inputKeys,
  longDate,
  nextSentence,
  plainWords,
  progressFor,
  rowText,
  scopeName,
  shortDate,
  unlockedText,
} from "./costs-model";
import "./costs.css";

export type CostsSaveResult =
  | { ok: true; data: OwnerCostsData }
  | { ok: false; kind: "error" | "changed" | "offline" };

type Question = "pct_high" | "jump" | "override";

type Entry = {
  text: string;
  unit: "paise" | "pct";
  from: string | null;
  confirmed: Question[];
};

type Editor = Entry & { key: PnlInputKey; showFixed: boolean };

const GROUPS: Array<{ id: string; title: string; small: string; optional?: boolean }> = [
  { id: "running", title: "Costs of running the restaurant", small: "Each one is for one month" },
  {
    id: "outside",
    title: "Sales outside Zomato and Swiggy",
    small: "Needed so profit is not too low",
  },
  {
    id: "optional",
    title: "Only for Net profit",
    small: "Skip this if you only need profit before interest and tax",
    optional: true,
  },
];

function parsed(entry: Entry) {
  return parseCostText(entry.text, entry.unit);
}

function plural(count: number, one: string, many: string): string {
  return count === 1 ? `1 ${one}` : `${count} ${many}`;
}

/** A chip that opens the month list (a native select over the chip, so it works with every input). */
function MonthPick({
  value,
  choices,
  saved = [],
  onChange,
  label,
  className = "pick",
  disabled,
  children,
}: {
  value: string;
  choices: readonly string[];
  saved?: readonly string[];
  onChange: (month: string) => void;
  label: string;
  className?: string;
  disabled?: boolean;
  children?: ReactNode;
}) {
  return (
    <span className={`${className} month-pick`}>
      {children ?? <>{monthLabel(value)} ▾</>}
      <select
        aria-label={label}
        value={value}
        disabled={disabled}
        onChange={(event) => onChange(event.target.value)}
      >
        {choices.map((month) => (
          <option key={month} value={month}>
            {monthLabel(month)}
            {saved.includes(month) ? " · saved" : ""}
          </option>
        ))}
      </select>
    </span>
  );
}

function CostBox({
  id,
  entry,
  label,
  describedBy,
  disabled,
  onText,
  locked,
  onEnter,
  autoFocus,
  inputRef,
}: {
  id: string;
  entry: Entry;
  label: string;
  describedBy: string;
  disabled?: boolean;
  onText: (text: string) => void;
  /** Staff and the read-only view: shown grey, not as a box to type in. */
  locked?: boolean;
  onEnter?: () => void;
  autoFocus?: boolean;
  inputRef?: (node: HTMLInputElement | null) => void;
}) {
  const pct = entry.unit === "pct";
  const error = parsed(entry).kind === "error";
  return (
    <label className={`fld${error ? " bad" : ""}${locked ? " off" : ""}`} htmlFor={id}>
      {pct ? null : <span className="pre">₹</span>}
      <input
        id={id}
        ref={inputRef}
        className={`fv${entry.text ? " has" : ""}`}
        inputMode="decimal"
        autoComplete="off"
        placeholder={pct ? "Percent" : "Amount"}
        aria-label={label}
        aria-describedby={describedBy}
        aria-invalid={error || undefined}
        disabled={disabled}
        // biome-ignore lint/a11y/noAutofocus: the editor opens on purpose to type a new number
        autoFocus={autoFocus}
        value={entry.text}
        onFocus={(event) => keepClearOfSaveBar(event.currentTarget)}
        onKeyDown={(event) => {
          if (event.key === "Enter" && onEnter) {
            event.preventDefault();
            onEnter();
          }
        }}
        onChange={(event) => onText(typedCostText(event.target.value, entry.unit))}
        onBlur={() => {
          const result = parsed(entry);
          if (result.kind === "ok" && entry.text.includes(".")) {
            const fixed =
              entry.unit === "pct" ? String(result.value) : (result.value / 100).toFixed(2);
            onText(typedCostText(fixed, entry.unit));
          }
        }}
      />
      <span className="suf">{pct ? "% of sales" : "a month"}</span>
    </label>
  );
}

/**
 * The sticky save bar sits over the bottom of the page. If the box being typed in (or the one just
 * focused) is under it, scroll up just enough to clear it, with room to spare.
 */
function keepClearOfSaveBar(node: Element | null) {
  if (!node || typeof window === "undefined") return;
  const bar = document.querySelector(".cost-savebar");
  if (!bar) return;
  const barTop = bar.getBoundingClientRect().top;
  const bottom = node.getBoundingClientRect().bottom;
  if (bottom > barTop - 12) window.scrollBy?.({ top: bottom - barTop + 20, behavior: "smooth" });
}

/**
 * A "please check" box. When it appears under the sticky save bar (a phone, typing low on the
 * page) it scrolls up just enough to be read and answered.
 */
function QuestionBox({ children }: { children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const node = ref.current;
    if (!node) return;
    const bar = document.querySelector(".cost-savebar");
    const barTop = bar ? bar.getBoundingClientRect().top : window.innerHeight;
    const box = node.getBoundingClientRect();
    if (box.bottom > barTop - 8) {
      window.scrollBy?.({ top: box.bottom - barTop + 16, behavior: "smooth" });
    }
  }, []);
  return (
    <div className="cost-q" aria-live="polite" ref={ref}>
      {children}
    </div>
  );
}

function UnitSwitch({
  unit,
  onUnit,
  disabled,
  label,
}: {
  unit: "paise" | "pct";
  onUnit: (unit: "paise" | "pct") => void;
  disabled?: boolean;
  label: string;
}) {
  return (
    <div className="unit">
      Enter as
      <span className="seg" role="toolbar" aria-label={label}>
        {(["pct", "paise"] as const).map((item) => (
          <button
            key={item}
            type="button"
            aria-pressed={unit === item}
            className={unit === item ? "on" : ""}
            disabled={disabled}
            onClick={() => onUnit(item)}
          >
            {item === "pct" ? "% of sales" : "₹ a month"}
          </button>
        ))}
      </span>
    </div>
  );
}

export function CostsScreen({
  data,
  showSidebar = false,
  sidebarLinks,
  links = {},
  onSave,
  onReload,
  readOnly = false,
  example = false,
  focus = null,
}: {
  data: OwnerCostsData;
  showSidebar?: boolean;
  sidebarLinks?: OverviewSidebarLinks;
  links?: { profile?: string; pnl?: string };
  onSave?: (changes: OwnerCostChange[]) => Promise<CostsSaveResult>;
  onReload?: () => void;
  readOnly?: boolean;
  example?: boolean;
  focus?: string | null;
}) {
  const editable = data.canEdit && !readOnly && Boolean(onSave);
  const [scope, setScope] = useState<string | null>(null);
  const [newFrom, setNewFrom] = useState(data.firstReportMonth);
  const [entries, setEntries] = useState<Partial<Record<PnlInputKey, Entry>>>({});
  const [foodUnit, setFoodUnit] = useState<"paise" | "pct">("pct");
  const [editor, setEditor] = useState<Editor | null>(null);
  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState<
    { kind: "saved"; text: string } | { kind: "error" | "changed" | "offline" } | null
  >(null);
  const [pickNote, setPickNote] = useState(false);
  const inputs = useRef(new Map<string, HTMLInputElement>());
  const choices = useMemo(
    () => costMonthChoices(data.firstReportMonth, data.currentMonth),
    [data.firstReportMonth, data.currentMonth],
  );
  const scopeLabel = scopeName(data, scope);

  const savedViews = useMemo(
    () =>
      Object.fromEntries(
        COST_INPUTS.map((def) => [def.key, buildRowView(data, scope, def.key)]),
      ) as Record<PnlInputKey, CostRowView>,
    [data, scope],
  );

  const questionsFor = (key: PnlInputKey, entry: Entry, value: number): Question[] => {
    const view = savedViews[key];
    const last = view.current ?? view.inherited;
    const out: Question[] = costSoftQuestions({
      unit: entry.unit,
      value,
      last: last ? { unit: last.unit, value: last.value } : null,
    });
    const keys = inputKeys(key);
    const wide = data.rows.some(
      (row) => row.outletId === null && row.supersededAt === null && keys.includes(row.key),
    );
    if (scope !== null && wide && !view.current && !view.upcoming) out.push("override");
    return out;
  };

  const drafts: CostDraft[] = [];
  let errorRows = 0;
  let questionRows = 0;
  let firstBlocked: PnlInputKey | null = null;
  for (const def of COST_INPUTS) {
    const entry = entries[def.key];
    if (!entry) continue;
    const result = parsed(entry);
    if (result.kind === "blank") continue;
    if (result.kind === "error") {
      errorRows += 1;
      firstBlocked ??= def.key;
      continue;
    }
    const open = questionsFor(def.key, entry, result.value).filter(
      (q) => !entry.confirmed.includes(q),
    );
    if (open.length > 0) {
      questionRows += 1;
      firstBlocked ??= def.key;
    }
    drafts.push({
      key: def.key,
      unit: entry.unit,
      value: result.value,
      from: entry.from ?? newFrom,
    });
  }
  const dirty = Object.values(entries).some((entry) => entry?.text);
  const confirmLeave = useDiscardGuard(dirty, "You have numbers not saved. Leave without saving?");
  // The save bar appears once something is typed; keep the box being typed in above it.
  const typedKey = JSON.stringify(Object.values(entries).map((entry) => entry?.text ?? ""));
  // biome-ignore lint/correctness/useExhaustiveDependencies: runs again whenever the typed text changes
  useEffect(() => {
    const active = document.activeElement;
    if (!dirty || !(active instanceof HTMLInputElement) || !active.closest(".costs-page")) return;
    const frame = requestAnimationFrame(() => keepClearOfSaveBar(active));
    return () => cancelAnimationFrame(frame);
  }, [dirty, typedKey]);

  const liveViews = useMemo(
    () =>
      Object.fromEntries(
        COST_INPUTS.map((def) => [
          def.key,
          buildRowView(data, scope, def.key, draftRows(drafts, scope)),
        ]),
      ) as Record<PnlInputKey, CostRowView>,
    [data, scope, JSON.stringify(drafts)],
  );
  const savedProgress = progressFor(savedViews);
  const progress = progressFor(liveViews);
  const unsavedAdds = progress.added - savedProgress.added;

  useEffect(() => {
    if (!focus) return;
    const node = document.getElementById(`cost-${focus}`);
    if (!node) return;
    node.scrollIntoView({ block: "center" });
    const target = node.querySelector<HTMLElement>("input, .cost-change");
    target?.focus({ preventScroll: true });
  }, [focus]);

  useEffect(() => {
    if (notice?.kind !== "saved") return;
    const timer = setTimeout(() => setNotice(null), 6000);
    return () => clearTimeout(timer);
  }, [notice]);

  const setEntry = (key: PnlInputKey, next: Partial<Entry>) => {
    setEntries((current) => {
      const before = current[key] ?? {
        text: "",
        unit: key === "food_packing" ? foodUnit : "paise",
        from: null,
        confirmed: [],
      };
      const merged = { ...before, ...next };
      if (next.text !== undefined || next.unit !== undefined)
        merged.confirmed = next.confirmed ?? [];
      return { ...current, [key]: merged };
    });
    setNotice((current) => (current?.kind === "saved" ? null : current));
  };

  const focusRow = (key: PnlInputKey | null) => {
    if (!key) return;
    const node = inputs.current.get(key);
    node?.focus();
    node?.scrollIntoView?.({ block: "center" });
  };

  const runSave = async (changes: OwnerCostChange[], after: () => void) => {
    if (!onSave || saving) return;
    setSaving(true);
    setNotice(null);
    const before = savedProgress;
    try {
      const result = await onSave(changes);
      if (!result.ok) {
        setNotice({ kind: result.kind });
        return;
      }
      const afterViews = Object.fromEntries(
        COST_INPUTS.map((def) => [def.key, buildRowView(result.data, scope, def.key)]),
      ) as Record<PnlInputKey, CostRowView>;
      const unlocked = unlockedText(before, progressFor(afterViews));
      const saved = plural(changes.length, "cost", "costs");
      setNotice({ kind: "saved", text: `Saved ${saved}.${unlocked ? ` ${unlocked}` : ""}` });
      after();
    } finally {
      setSaving(false);
    }
  };

  const saveAll = () => {
    if (errorRows > 0 || questionRows > 0) {
      focusRow(firstBlocked);
      return;
    }
    if (drafts.length === 0) return;
    void runSave(draftChanges(drafts, scope), () => setEntries({}));
  };

  const onScope = (ids: OutletPickerSelection) => {
    const next =
      ids === null || ids.length === data.outlets.length
        ? null
        : ids.length === 1
          ? (ids[0] ?? null)
          : undefined;
    if (next === undefined) {
      setPickNote(true);
      return;
    }
    setPickNote(false);
    if (next === scope) return;
    if (
      dirty &&
      !window.confirm(
        "You have numbers not saved. Save or discard them first. Discard them and switch?",
      )
    ) {
      return;
    }
    setEntries({});
    setEditor(null);
    setScope(next);
  };

  const saveLabel =
    errorRows > 0
      ? `Fix ${plural(errorRows, "row", "rows")} to save`
      : questionRows > 0
        ? `Answer ${plural(questionRows, "question", "questions")} to save`
        : drafts.length > 0
          ? `Save ${plural(drafts.length, "cost", "costs")}`
          : "Save costs";
  const saveOff = saving || (drafts.length === 0 && errorRows === 0);
  const anySaved = COST_INPUTS.some(
    (def) => savedViews[def.key].current || savedViews[def.key].upcoming,
  );
  const lastChange = data.rows.reduce<string | null>((latest, row) => {
    const stamp =
      row.supersededAt && row.supersededAt > row.createdAt ? row.supersededAt : row.createdAt;
    return !latest || stamp > latest ? stamp : latest;
  }, null);
  const next = nextSentence(progress);
  const pnlLink = (text = "Open P&L ›") =>
    links.pnl ? (
      <Link
        to={links.pnl}
        reloadDocument={loadsPreviewPage(links.pnl)}
        onClick={(event) => (confirmLeave() ? undefined : event.preventDefault())}
      >
        {text}
      </Link>
    ) : (
      <span>{text}</span>
    );

  const questionLine = (
    key: PnlInputKey,
    entry: Entry,
    value: number,
    onConfirm: (q: Question) => void,
  ) => {
    const open = questionsFor(key, entry, value).filter((q) => !entry.confirmed.includes(q));
    const first = open[0];
    if (!first) return null;
    const view = savedViews[key];
    const last = view.current ?? view.inherited;
    const shown = rowText(entry.unit, value);
    const text =
      first === "pct_high"
        ? `That means ₹${value} of every ₹100 you sell goes on food and packing. Is that right?`
        : first === "jump" && last
          ? `Last time this was ${rowText(last.unit, last.value).amount}. Now ${shown.amount}. Is that right?`
          : `${scopeLabel} will now use its own ${shown.amount}. Your All-outlets ${view.inherited ? rowText(view.inherited.unit, view.inherited.value).amount : "number"} will then cover only your other outlets (${data.outlets.length - 1}). Change it if it still includes ${scopeLabel}.`;
    return (
      <QuestionBox key={first}>
        <span>{text}</span>
        <span className="cost-q-act">
          <button type="button" className="cost-yes" onClick={() => onConfirm(first)}>
            {first === "override" ? "OK, I understand" : "Yes, it's right"}
          </button>
          {first === "override" ? null : (
            <button type="button" className="cost-fix" onClick={() => focusRow(key)}>
              Fix it
            </button>
          )}
        </span>
      </QuestionBox>
    );
  };

  const renderEditor = (def: (typeof COST_INPUTS)[number], view: CostRowView) => {
    if (!editor || editor.key !== def.key) return null;
    const text = COST_TEXT[def.key];
    const result = parsed(editor);
    const from = editor.from ?? data.currentMonth;
    const id = `cost-edit-${def.key}`;
    const sameMonth = view.history.find((line) => line.row.effectiveFrom === from);
    const earlier = view.history.filter((line) => line.row.effectiveFrom < from);
    const before = earlier[0] ?? null;
    // With several older numbers, "Dec and earlier stay ₹X" would be wrong for the oldest months.
    const several = earlier.length > 1;
    const beforeLabel = monthLabel(addMonths(from, -1));
    let preview: ReactNode = null;
    if (result.kind === "ok") {
      const shown = rowText(editor.unit, result.value);
      preview =
        editor.unit === "pct" ? (
          <>
            From <b>{monthLabel(from)}</b>, food and packing is <b>{pctText(result.value)}</b> of
            your Total sales.{" "}
            {several ? (
              <b>Earlier months keep their own numbers.</b>
            ) : before ? (
              <b>{beforeLabel} and earlier stay as they are.</b>
            ) : null}
          </>
        ) : (
          <>
            From <b>{monthLabel(from)}</b>, {text.lower} is <b>{shown.amount} a month</b>, about{" "}
            <b>₹{perDayRupees(result.value, from).toLocaleString("en-IN")} a day</b> in{" "}
            {monthName(from)} ({daysInMonthOf(from)} days).{" "}
            {several ? (
              <b>Earlier months keep their own numbers.</b>
            ) : before ? (
              <b>
                {beforeLabel} and earlier stay {rowText(before.row.unit, before.row.value).amount}.
              </b>
            ) : null}{" "}
            We keep every old number.
          </>
        );
      if (sameMonth) {
        preview = (
          <>
            {preview} This replaces the number you saved for {monthLabel(from)}. The old one stays
            in the history list under Fixed mistakes.
          </>
        );
      }
    }
    const blocked =
      result.kind !== "ok" ||
      questionsFor(def.key, editor, result.value).some((q) => !editor.confirmed.includes(q));
    const save = () => {
      if (result.kind !== "ok" || blocked) {
        inputs.current.get(`edit-${def.key}`)?.focus();
        return;
      }
      const key = editor.unit === "pct" ? (def.pctKey ?? def.moneyKey) : def.moneyKey;
      void runSave(
        [
          {
            outletId: scope,
            key: key as OwnerCostChange["key"],
            unit: editor.unit,
            value: result.value,
            effectiveFrom: from,
          },
        ],
        () => setEditor(null),
      );
    };
    return (
      <div className="ed" data-testid="cost-editor">
        <div className="ed-top">
          <div>
            <div className="lab" id={`${id}-lab`}>
              {text.newLabel}
            </div>
            <CostBox
              id={id}
              entry={editor}
              label={text.newLabel}
              describedBy={`${id}-msg`}
              autoFocus
              inputRef={(node) => {
                if (node) inputs.current.set(`edit-${def.key}`, node);
              }}
              onText={(value) => setEditor({ ...editor, text: value, confirmed: [] })}
              onEnter={save}
            />
            {def.pctKey ? (
              <UnitSwitch
                unit={editor.unit}
                label="Enter food & packing as"
                onUnit={(unit) => setEditor({ ...editor, unit, text: "", confirmed: [] })}
              />
            ) : null}
            <p
              className="cost-err"
              id={`${id}-msg`}
              role={result.kind === "error" ? "alert" : undefined}
            >
              {result.kind === "error" ? result.message : ""}
            </p>
          </div>
          <div>
            <div className="lab">Counts from</div>
            <MonthPick
              className="mchip"
              value={from}
              choices={choices}
              saved={view.history.map((line) => line.row.effectiveFrom)}
              label={`${def.label}: counts from`}
              onChange={(month) =>
                setEditor({ ...editor, from: month, confirmed: editor.confirmed })
              }
            >
              <span>{monthLabel(from)}</span>
              <em>▾ pick a month</em>
            </MonthPick>
          </div>
        </div>
        {result.kind === "ok"
          ? questionLine(def.key, editor, result.value, (q) =>
              setEditor({ ...editor, confirmed: [...editor.confirmed, q] }),
            )
          : null}
        {preview ? <p className="ed-pre">{preview}</p> : null}
        <div className="ed-act">
          <button type="button" className="no" onClick={() => setEditor(null)}>
            Cancel
          </button>
          <button type="button" className="go" onClick={save} aria-disabled={blocked || saving}>
            {saving ? "Saving…" : "Save change"}
          </button>
        </div>
        <div className="hs-t">
          <span>{def.label} history</span>
          <span>{scopeLabel}</span>
        </div>
        {result.kind === "ok" ? (
          <div className="hs-r draft">
            <div className="f">{monthLabel(from)}</div>
            <div className="a">{rowText(editor.unit, result.value).amount}</div>
            <div className="u">Not saved yet</div>
            <div className="d">New</div>
          </div>
        ) : null}
        {view.history.map((line) => (
          <div className="hs-r" key={line.row.id}>
            <div className="f">{monthLabel(line.row.effectiveFrom)}</div>
            <div className="a">{rowText(line.row.unit, line.row.value).amount}</div>
            <div className="u">
              {line.now ? (
                <>
                  <span className="now">Now</span> · {line.used}
                </>
              ) : (
                line.used
              )}
            </div>
            <div className="d">Added {shortDate(line.row.createdAt)}</div>
          </div>
        ))}
        {view.history.length === 1 ? <div className="hs-more">No earlier numbers.</div> : null}
        {view.fixed.length > 0 ? (
          <div className="hs-more">
            {editor.showFixed ? null : (
              <>
                {plural(view.fixed.length, "fixed mistake is", "fixed mistakes are")} hidden.{" "}
                <button
                  type="button"
                  className="cost-link"
                  onClick={() => setEditor({ ...editor, showFixed: true })}
                >
                  Show {view.fixed.length === 1 ? "it" : "them"}
                </button>
              </>
            )}
          </div>
        ) : null}
        {editor.showFixed
          ? view.fixed.map((line) => (
              <div className="hs-r gone" key={line.row.id}>
                <div className="f">{monthLabel(line.row.effectiveFrom)}</div>
                <div className="a">{rowText(line.row.unit, line.row.value).amount}</div>
                <div className="u">{line.used}</div>
                <div className="d">Added {shortDate(line.row.createdAt)}</div>
              </div>
            ))
          : null}
      </div>
    );
  };

  const renderRow = (def: (typeof COST_INPUTS)[number]) => {
    const view = savedViews[def.key];
    const text = COST_TEXT[def.key];
    const optional = def.group === "optional";
    const saved = view.current ?? view.upcoming;
    const open = editor?.key === def.key;
    const helperId = `cost-${def.key}-help`;
    const msgId = `cost-${def.key}-msg`;
    const label = (
      <div className="l">
        <span id={`cost-${def.key}-name`}>{def.label}</span>
        <InfoTooltip label={def.label} className="i week-i">
          {text.info}
        </InfoTooltip>
        <small id={helperId}>{text.helper}</small>
        <small className="un">{text.neededFor}</small>
      </div>
    );
    if (saved) {
      const shown = rowText(saved.unit, saved.value);
      return (
        <div
          className={`cr${optional ? " optr" : ""}`}
          id={`cost-${def.key}`}
          key={def.key}
          data-row={def.key}
          data-state={view.status.state}
        >
          {label}
          <div className="in">
            <div className="vv">
              <b>{shown.amount}</b>
              <span>{shown.suffix}</span>
            </div>
            <div className="vf">
              {view.current
                ? `From ${monthLabel(saved.effectiveFrom)}`
                : `Starts ${monthLabel(saved.effectiveFrom)}`}
              {example ? <span className="xtag">EXAMPLE</span> : null}
            </div>
            {view.overrides > 0 ? (
              <div className="vf cost-own">
                {plural(view.overrides, "outlet has its own", "outlets have their own")}
              </div>
            ) : null}
            {view.status.state === "mixed" ? (
              <p className="cost-warn">
                Your outlets enter this differently, so it can't be added into one All-outlets
                figure yet.
              </p>
            ) : null}
          </div>
          <div className="cstat">
            {editable ? (
              <button
                type="button"
                className="cost-link cost-change"
                aria-label={`${open ? "Close" : "Change"} ${def.label}`}
                aria-expanded={open}
                onClick={() =>
                  setEditor(
                    open
                      ? null
                      : {
                          key: def.key,
                          text: "",
                          unit: saved.unit,
                          from: data.currentMonth,
                          confirmed: [],
                          showFixed: false,
                        },
                  )
                }
              >
                {open ? "Close" : "Change"}
              </button>
            ) : null}
            {view.history.length >= 2 ? <small>History ({view.history.length})</small> : null}
          </div>
          {renderEditor(def, view)}
        </div>
      );
    }
    const entry: Entry = entries[def.key] ?? {
      text: "",
      unit: def.key === "food_packing" ? foodUnit : "paise",
      from: null,
      confirmed: [],
    };
    const result = parsed(entry);
    const from = entry.from ?? newFrom;
    return (
      <div
        className={`cr${optional ? " optr" : ""}`}
        id={`cost-${def.key}`}
        key={def.key}
        data-row={def.key}
        data-state={view.status.state}
      >
        {label}
        <div className="in">
          <CostBox
            id={`cost-${def.key}-box`}
            entry={entry}
            label={def.label}
            describedBy={`${helperId} ${msgId}`}
            disabled={!editable || saving}
            inputRef={(node) => {
              if (node) inputs.current.set(def.key, node);
              else inputs.current.delete(def.key);
            }}
            onText={(value) => setEntry(def.key, { text: value })}
            locked={!editable}
            onEnter={() => {
              const index = COST_INPUTS.findIndex((item) => item.key === def.key);
              const nextDef = COST_INPUTS.slice(index + 1).find((item) =>
                inputs.current.has(item.key),
              );
              if (nextDef) inputs.current.get(nextDef.key)?.focus();
            }}
          />
          {def.pctKey ? (
            <UnitSwitch
              unit={entry.unit}
              label="Enter food & packing as"
              disabled={!editable || saving}
              onUnit={(unit) => {
                setFoodUnit(unit);
                setEntry(def.key, { unit, text: "" });
              }}
            />
          ) : null}
          {view.inherited ? (
            <p className="cost-inh">
              Using All outlets: {rowText(view.inherited.unit, view.inherited.value).amount}
            </p>
          ) : null}
          <p className="cost-err" id={msgId} role={result.kind === "error" ? "alert" : undefined}>
            {result.kind === "error" ? result.message : ""}
          </p>
          {result.kind === "ok"
            ? questionLine(def.key, entry, result.value, (q) =>
                setEntry(def.key, { confirmed: [...entry.confirmed, q] }),
              )
            : null}
        </div>
        {result.kind === "ok" ? (
          <div className="cstat will">
            Will add
            <small>
              <MonthPick
                value={from}
                choices={choices}
                label={`${def.label}: counts from`}
                onChange={(month) => setEntry(def.key, { from: month, confirmed: entry.confirmed })}
              >
                From {monthLabel(from)} ▾
              </MonthPick>
            </small>
          </div>
        ) : view.status.state === "starts" && view.status.startsFrom ? (
          <div className="cstat na">Starts {monthLabel(view.status.startsFrom)}</div>
        ) : view.inherited ? (
          <div className="cstat inh">All outlets</div>
        ) : (
          <div className="cstat na">Not added</div>
        )}
      </div>
    );
  };

  return (
    <div
      className="owner-dash ecomnomics costs-page"
      data-theme="light"
      data-testid="owner-costs"
      aria-busy={saving || undefined}
    >
      <div className="app">
        {showSidebar ? <OverviewSidebar current="Settings" links={sidebarLinks} /> : null}
        <main>
          <div className="wrap">
            <OwnerPageHeader
              title="Settings"
              subtitle="The costs only you know. We use them to work out your profit"
            >
              <OutletPicker
                outlets={data.outlets}
                selectedIds={scope === null ? null : [scope]}
                onChange={onScope}
              />
            </OwnerPageHeader>
            <nav className="tabs" aria-label="Settings">
              {links.profile ? (
                <Link
                  to={links.profile}
                  onClick={(event) => (confirmLeave() ? undefined : event.preventDefault())}
                >
                  Profile
                </Link>
              ) : (
                <span>Profile</span>
              )}
              <span className="on" aria-current="page">
                Your costs
              </span>
            </nav>
            {example ? (
              <div className="exb">
                <b>EXAMPLE VALUES.</b> These numbers are made up to show how changing a cost and its
                history look. Nothing here is real, and nothing here is saved.
              </div>
            ) : null}
            {pickNote ? (
              <p className="cost-warn" role="status">
                Pick All outlets or one outlet. Costs are saved for one of those.
              </p>
            ) : null}
            <div className="chipsrow" data-testid="costs-chips">
              <span className="c">
                <i className="live" />
                Costs for <b>{scopeLabel}</b>
              </span>
              <span className="c">
                First report{" "}
                <b>{data.firstReportDay ? dayLabel(data.firstReportDay) : "not in yet"}</b>
              </span>
              <span className="c">
                New numbers count from{" "}
                <MonthPick
                  value={newFrom}
                  choices={choices}
                  label="New numbers count from"
                  disabled={!editable}
                  onChange={setNewFrom}
                />
              </span>
              <span className="c">
                Last change · <b>{lastChange ? longDate(lastChange) : "nothing saved yet"}</b>
              </span>
            </div>
            <div
              className="owner-data-callout"
              style={{ "--callout-lines": 3, "--callout-lines-narrow": 6 } as CSSProperties}
            >
              <p>
                Nothing here is guessed. A cost you leave blank stays <b>Not added</b> on your P&L.
              </p>
              <p>A monthly amount is spread evenly over the days of that month on your P&L.</p>
              <p>Change a number later and we keep the old one for the months before.</p>
            </div>

            <section className="panel" aria-label="Costs added" data-testid="costs-progress">
              <div className="pg-top">
                <div>
                  <div className="pg-big">
                    {progress.added} of {progress.total}
                  </div>
                  <div className="pg-cap">
                    costs added{unsavedAdds > 0 ? ` · ${unsavedAdds} not saved` : ""}
                  </div>
                </div>
                <div
                  className="pg-bar"
                  role="progressbar"
                  aria-valuemin={0}
                  aria-valuemax={progress.total}
                  aria-valuenow={progress.added}
                  aria-valuetext={`${progress.added} of ${progress.total} costs added`}
                >
                  {COST_INPUTS.map((def, index) => (
                    <i key={def.key} className={index < progress.added ? "on" : ""} />
                  ))}
                </div>
              </div>
              <div className="pg-ms">
                {progress.milestones.map((m) => {
                  const ok = m.missing.length === 0;
                  return (
                    <div className={ok ? "m ok" : "m"} key={m.key} data-milestone={m.key}>
                      <div className="n">{m.label}</div>
                      <div className="v">
                        {m.have} <small>of {m.need}</small>
                      </div>
                      <div className="s">
                        {ok ? "✓ Ready on your P&L" : `Needs ${m.missing.length} more`}
                      </div>
                    </div>
                  );
                })}
              </div>
              <p className="pg-next">
                {next ? (
                  <>
                    <b>Next:</b> {next} {pnlLink()}
                  </>
                ) : (
                  <>
                    <b>All done.</b> Every profit line can show on your P&L. {pnlLink()}
                  </>
                )}
              </p>
            </section>

            <section className="panel" aria-label="Your costs">
              <div className="ph">
                <div>
                  <div className="pt">
                    Your costs{" "}
                    <InfoTooltip label="Your costs" className="i week-i">
                      {COSTS_INFO}
                    </InfoTooltip>
                  </div>
                  <div className="ps">
                    {scope === null
                      ? `${data.restaurantName} · ${scopeLabel}. One total for your whole business. Pick an outlet at the top to give it its own numbers.`
                      : `${data.restaurantName} · ${scopeLabel}. These numbers are for ${scopeLabel} only. An outlet's own number replaces All outlets for it.`}
                  </div>
                </div>
              </div>
              {!editable ? (
                <p className="cost-ro" role="note">
                  {readOnly
                    ? "Read only. This view cannot change costs."
                    : "View only. Only the owner can change these costs."}
                </p>
              ) : null}
              <div className="cl">
                {GROUPS.map((group) => (
                  <div key={group.id} className="cost-group">
                    <div className={group.optional ? "grp opt" : "grp"}>
                      <span>
                        {group.title}
                        {group.optional ? <b>OPTIONAL</b> : null}
                      </span>
                      <small>{group.small}</small>
                    </div>
                    {COST_INPUTS.filter((def) => def.group === group.id).map(renderRow)}
                  </div>
                ))}
              </div>
              {editable ? (
                <div className="cf">
                  <p>
                    {anySaved ? (
                      <>
                        Open a row with <b>Change</b> to give it a new number from a later month.
                        The old number stays for the months before.
                      </>
                    ) : (
                      <>
                        Type a number in any row, then save. Leave a row blank and it stays{" "}
                        <b>Not added</b>. You can add the rest later.
                      </>
                    )}
                  </p>
                  <button
                    type="button"
                    className={saveOff ? "go off" : "go"}
                    aria-disabled={saveOff}
                    onClick={saveAll}
                    data-testid="costs-save"
                  >
                    {saving ? "Saving…" : saveLabel}
                  </button>
                </div>
              ) : null}
              <div className="cost-notice" role="status" aria-live="polite">
                {notice?.kind === "saved" ? (
                  <p className="cost-saved">
                    {notice.text} {pnlLink()}
                  </p>
                ) : notice?.kind === "changed" ? (
                  <p className="cost-bad">
                    These costs changed since you opened this page. Reload to see them.{" "}
                    {onReload ? (
                      <button type="button" className="cost-link" onClick={onReload}>
                        Reload
                      </button>
                    ) : null}
                  </p>
                ) : notice ? (
                  <p className="cost-bad">
                    Couldn't save. Nothing was changed.
                    {notice.kind === "offline" ? " Check your internet." : ""} Try again.{" "}
                    <button type="button" className="cost-link" onClick={saveAll}>
                      Try again
                    </button>
                  </p>
                ) : null}
              </div>
              <p className="pl-note" data-testid="costs-plain-words">
                <b>In plain words:</b> {plainWords(progress, liveViews)} {pnlLink()}
              </p>
              {dirty && editable ? (
                <div className="cost-savebar" data-testid="costs-savebar">
                  <span>{plural(drafts.length + errorRows, "number", "numbers")} not saved</span>
                  <button type="button" className="cost-link" onClick={() => setEntries({})}>
                    Discard
                  </button>
                  <button
                    type="button"
                    className={saveOff ? "go off" : "go"}
                    aria-disabled={saveOff}
                    onClick={saveAll}
                  >
                    {saving ? "Saving…" : saveLabel}
                  </button>
                </div>
              ) : null}
            </section>
          </div>
        </main>
      </div>
    </div>
  );
}
