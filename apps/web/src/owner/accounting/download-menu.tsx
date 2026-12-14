import type { AccountingColumn, AccountingData } from "@rakazo/contracts";
import { useEffect, useRef, useState } from "react";
import { accountingCsv } from "./accounting-model";

/**
 * ↓ Download: a CSV that is the screen (rows, columns, small lines, bank payments) and the PDF,
 * which is this page's print view (A4 portrait; see accounting.css) saved as PDF.
 */
export function DownloadMenu({
  data,
  columns,
  rangeLabel,
  fileName,
  disabled,
}: {
  data: AccountingData;
  columns: readonly AccountingColumn[];
  rangeLabel: string;
  fileName: string;
  disabled?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const onDown = (event: MouseEvent) => {
      if (ref.current && !ref.current.contains(event.target as Node)) setOpen(false);
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") setOpen(false);
    };
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);
  const csv = () => {
    const text = accountingCsv({
      data,
      columns,
      restaurant: data.accounting.restaurantName,
      rangeLabel,
    });
    // A byte-order mark so Excel reads ₹ and ≈ correctly.
    const blob = new Blob([`\uFEFF${text}`], { type: "text/csv;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = `${fileName}.csv`;
    document.body.append(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    setOpen(false);
  };
  const pdf = () => {
    setOpen(false);
    // The print dialog's "Save as PDF" makes the PDF from the print view.
    setTimeout(() => window.print(), 0);
  };
  return (
    <div className="acct-dl" ref={ref}>
      <button
        type="button"
        className="btn dl"
        aria-haspopup="menu"
        aria-expanded={open}
        disabled={disabled}
        onClick={() => setOpen((value) => !value)}
        data-testid="acct-download"
      >
        ↓ Download ▾
      </button>
      {open ? (
        <div className="acct-dl-menu" role="menu">
          <button type="button" role="menuitem" onClick={csv} data-testid="acct-csv">
            CSV for Excel
            <small>the same rows and figures as this page</small>
          </button>
          <button type="button" role="menuitem" onClick={pdf} data-testid="acct-pdf">
            PDF
            <small>print this page, then Save as PDF</small>
          </button>
        </div>
      ) : null}
    </div>
  );
}
