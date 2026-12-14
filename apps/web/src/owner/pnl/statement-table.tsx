// biome-ignore-all lint/a11y/useSemanticElements: a grid of divs lays the columns out; the table roles keep it a table for screen readers.
// biome-ignore-all lint/a11y/useFocusableInteractive: these rows and cells are read only, not controls.
import type { PnlCell, PnlColumn } from "@rakazo/contracts";
import { Link } from "react-router-dom";
import { costsLinkFor, loadsPreviewPage } from "../blocks/preview-link";
import { InfoTooltip } from "../overview/info-tooltip";
import type { CellFace, StatementRowDef, StatementSectionDef } from "./pnl-model";
import { cellFace } from "./pnl-model";

const NA: PnlCell = {
  state: "na",
  paise: null,
  confirmedPaise: null,
  per100: null,
  previousPaise: null,
};

function ColumnHead({ column, note }: { column: PnlColumn; note?: string | null }) {
  if (column.app) {
    const zomato = column.app === "zomato";
    return (
      <span className={zomato ? "pill pz" : "pill ps2"}>
        <span className="lg">{zomato ? "Z" : "S"}</span>
        {column.name}
      </span>
    );
  }
  if (column.outletId == null) return <span className="bh">{column.name}</span>;
  return (
    <>
      <span className="st-oh" title={column.name}>
        {column.name}
      </span>
      {note ? <small className="st-ohn">{note}</small> : null}
    </>
  );
}

/** Words one cell (P&L uses cellFace; other statements pass their own). */
export type StatementFace<C extends PnlColumn> = (input: {
  cell: C["rows"][string] | undefined;
  row: StatementRowDef;
  column: C;
}) => CellFace;

function Value({ face, addLink }: { face: CellFace; addLink?: string }) {
  return (
    <>
      <div className={`m${face.tone ? ` ${face.tone}` : ""}`} data-state={face.state}>
        {face.approx ? <span className="ap">≈</span> : null}
        {face.approx ? " " : ""}
        {addLink && face.state === "not-added" ? (
          <Link className="st-add" to={addLink} reloadDocument={loadsPreviewPage(addLink)}>
            {face.main}
          </Link>
        ) : (
          face.main
        )}
      </div>
      <div className="s" data-state={face.state}>
        {face.sub ?? ""}
        {face.tip ? (
          <InfoTooltip label={face.sub ?? face.main} className="i week-i">
            {face.tip}
          </InfoTooltip>
        ) : null}
      </div>
      {face.note ? <div className="s note">{face.note}</div> : null}
      {face.before != null ? <div className="s prev">{face.before}</div> : null}
    </>
  );
}

/**
 * The P&L statement: sections, indented parts, highlighted totals, and a value with a small line
 * under it in every cell. A column is an app (By app) or an outlet (By outlet). Restaurant-wide
 * rows (your costs and profit) show one value across the app columns, or each outlet's own.
 * Every state a cell can be in is worded in pnl-model.ts, never here.
 */
export function StatementTable<C extends PnlColumn = PnlColumn>({
  columns,
  sections,
  view,
  rangeDays,
  showPrevious,
  actionLink,
  face,
  ariaLabel = "Profit and loss statement",
  columnNote,
}: {
  /** Where a section's action ("Add in Settings ›") goes. Plain text without it. */
  actionLink?: string;
  /** Words each cell; default is the P&L's cellFace. */
  face?: StatementFace<C>;
  ariaLabel?: string;
  /** A small line under an outlet column's name (Accounting: the outlet's GSTIN). */
  columnNote?: (column: C) => string | null;
  columns: readonly C[];
  sections: readonly StatementSectionDef[];
  view: "app" | "outlet";
  rangeDays: number;
  showPrevious: boolean;
}) {
  const total = columns.find((column) => column.isTotal) ?? columns[0];
  const wide = columns.length > 3;
  return (
    <div className="st-scroll">
      <div
        className={`st-tbl${wide ? " wide" : ""}`}
        role="table"
        aria-label={ariaLabel}
        data-view={view}
        data-cols={columns.length}
        style={{ "--st-cols": columns.length } as React.CSSProperties}
      >
        <div className="st-hd" role="row">
          <div role="columnheader">Item</div>
          {columns.map((column) => (
            <div key={column.key} role="columnheader" data-col={column.key}>
              <ColumnHead column={column} note={columnNote?.(column)} />
            </div>
          ))}
        </div>
        {sections.map((section) => (
          <div key={section.key} className="st-section" role="rowgroup" data-section={section.key}>
            <div className="st-sec">
              {section.title}
              {section.action ? (
                actionLink ? (
                  <Link
                    className="st-act"
                    to={actionLink}
                    reloadDocument={loadsPreviewPage(actionLink)}
                  >
                    {section.action}
                  </Link>
                ) : (
                  <span className="st-act">{section.action}</span>
                )
              ) : null}
            </div>
            {section.rows.map((row) => (
              <Row
                key={row.id ?? row.key}
                row={row}
                columns={columns}
                total={total}
                view={view}
                rangeDays={rangeDays}
                showPrevious={showPrevious}
                costsLink={actionLink}
                faceOf={face}
              />
            ))}
          </div>
        ))}
      </div>
    </div>
  );
}

function Row<C extends PnlColumn>({
  row,
  columns,
  total,
  view,
  rangeDays,
  showPrevious,
  costsLink,
  faceOf,
}: {
  costsLink?: string;
  faceOf?: StatementFace<C>;
  row: StatementRowDef;
  columns: readonly C[];
  total: C | undefined;
  view: "app" | "outlet";
  rangeDays: number;
  showPrevious: boolean;
}) {
  const spanned = Boolean(row.span) && view === "app";
  const face = (column: C) =>
    faceOf
      ? faceOf({ cell: column.rows[row.key] as C["rows"][string] | undefined, row, column })
      : cellFace({
          cell: column.rows[row.key] ?? NA,
          row,
          column,
          rangeDays,
          showPrevious,
        });
  // A "Not added" cell opens Settings > Your costs on that cost's row.
  const addLink = costsLink ? costsLinkFor(costsLink, row.key) : undefined;
  const className = `st-r${row.indent ? " sub" : ""}${row.total ? " tot" : ""}`;
  return (
    <div className={className} role="row" data-row={row.id ?? row.key}>
      <div className="l" role="rowheader">
        {row.label}
        <InfoTooltip label={row.label} className="i week-i">
          {row.help}
        </InfoTooltip>
        {row.small ? <small>{row.small}</small> : null}
      </div>
      {spanned && total ? (
        <div className="c span" role="cell" data-col={total.key}>
          <Value face={face(total)} addLink={addLink} />
        </div>
      ) : (
        columns.map((column) => (
          <div key={column.key} className="c" role="cell" data-col={column.key}>
            <Value face={face(column)} addLink={addLink} />
          </div>
        ))
      )}
    </div>
  );
}
