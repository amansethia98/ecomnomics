import type { OwnerMetricsSeriesPoint } from "@rakazo/contracts";
import { addIsoDays, isSettledPayoutKey } from "@rakazo/contracts";
import { isAwaitingArrival } from "./arrival";
import type { BlockPlatform, NamedPlatform, SplitSeries } from "./format";
import {
  figureReach,
  partialKind,
  periodLabel,
  pickValue,
  plainNumber,
  platformFigure,
  shortDay,
} from "./format";
import { isNamedPlatform, tidyName } from "./platforms";

export type Cell = string | number | null;
export interface Sheet {
  name: string;
  rows: Cell[][];
}

/**
 * Metric rows by period, as numbers (rupees for money), laid out like the
 * table: on All, a figure that cannot be added across platforms gets one row
 * per platform. A missing figure is an empty cell, and the Notes column names
 * the missing or late days.
 */
export function metricsSheet(
  name: string,
  rows: ReadonlyArray<{ key: string; label: string }>,
  series: readonly OwnerMetricsSeriesPoint[],
  platform: BlockPlatform,
  platforms: readonly NamedPlatform[],
  split: SplitSeries | undefined,
  words: {
    metric: string;
    notes: string;
    missing: string;
    late: string;
    /** A platform's name; any platform, not only Zomato and Swiggy. */
    platformName?: (id: NamedPlatform) => string;
    zomato?: string;
    swiggy?: string;
    /** Header words for a cut period: "so far", "part week", "part month". */
    soFar?: string;
    partWeek?: string;
    partMonth?: string;
    /** The note for a settled-payout row: "Settled payouts so far cover up to 21 Nov". */
    settled?: (date: string) => string;
  },
  clock: { today?: string; hourIst?: number; grain?: string | null } = {},
): Sheet {
  const periodHeader = (point: OwnerMetricsSeriesPoint): string => {
    const kind = partialKind(point, clock.grain, {
      newest: point === series.at(-1),
      today: clock.today,
    });
    const word =
      kind === "so_far"
        ? words.soFar
        : kind === "part" || point.isPartialWeek
          ? clock.grain === "month"
            ? words.partMonth
            : words.partWeek
          : undefined;
    return word ? `${periodLabel(point)} (${word})` : periodLabel(point);
  };
  const header: Cell[] = [words.metric, ...series.map(periodHeader), words.notes];
  const lastDay = series.length > 0 ? addIsoDays(series[series.length - 1]?.to ?? "", -1) : "";
  const platformName = (named: NamedPlatform) =>
    words.platformName?.(named) ??
    (named === "zomato" ? words.zomato : named === "swiggy" ? words.swiggy : undefined) ??
    tidyName(named);
  const lines: Array<{ key: string; label: string; platform: BlockPlatform }> = rows.flatMap(
    (row) => {
      if (platform !== "all" || platforms.length < 2) return [{ ...row, platform }];
      const combined = series.some((point) =>
        point.values.some((value) => value.key === row.key && value.platform === "all"),
      );
      return combined
        ? [{ ...row, platform }]
        : platforms.map((named) => ({
            key: row.key,
            label: `${row.label} · ${platformName(named)}`,
            platform: named as BlockPlatform,
          }));
    },
  );
  const body = lines.flatMap((line) => {
    const notes = new Set<string>();
    // Settled payouts land after the orders: say how far they reach, not that days are missing.
    const settledRow = isSettledPayoutKey(line.key) && words.settled != null;
    if (settledRow) {
      const named = line.platform === "all" ? platforms : [line.platform as NamedPlatform];
      for (const each of named) {
        const reach = figureReach(series, line.key, each, split);
        if (reach && reach < lastDay) {
          const who = named.length > 1 ? `${platformName(each)}: ` : "";
          notes.add(`${who}${words.settled?.(shortDay(reach))}`);
        }
      }
    }
    const cells = series.map((point) => {
      const value = isNamedPlatform(line.platform)
        ? platformFigure(point, line.key, line.platform, split)
        : pickValue(point.values, line.key, line.platform).value;
      if (settledRow) {
        // Explained once, above.
      } else if (value?.missingDates.length) {
        const awaiting = (day: string) =>
          clock.today != null &&
          isAwaitingArrival(value.platform, day, clock.today, clock.hourIst, platforms);
        const gone = value.missingDates.filter((day) => !awaiting(day));
        const coming = value.missingDates.filter(awaiting);
        const who = value.platform === "all" ? "" : `${platformName(value.platform)} `;
        if (gone.length) notes.add(`${who}${words.missing}: ${gone.join(", ")}`);
        if (coming.length) notes.add(`${who}${words.late}: ${coming.join(", ")}`);
      } else if (value?.health === "late") {
        notes.add(`${words.late}: ${periodLabel(point)}`);
      }
      return plainNumber(value);
    });
    // A row with no figure in the range is left out, as the table leaves it out.
    if (cells.every((cell) => cell == null)) return [];
    return [[line.label, ...cells, [...notes].join("; ") || null] as Cell[]];
  });
  return { name, rows: [header, ...body] };
}

function escapeXml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function columnName(index: number): string {
  let name = "";
  for (let n = index + 1; n > 0; n = Math.floor((n - 1) / 26)) {
    name = String.fromCharCode(65 + ((n - 1) % 26)) + name;
  }
  return name;
}

function sheetXml(sheet: Sheet): string {
  const rows = sheet.rows
    .map((row, r) => {
      const cells = row
        .map((cell, c) => {
          const ref = `${columnName(c)}${r + 1}`;
          if (cell == null || cell === "") return "";
          if (typeof cell === "number" && Number.isFinite(cell))
            return `<c r="${ref}"><v>${cell}</v></c>`;
          return `<c r="${ref}" t="inlineStr"><is><t>${escapeXml(String(cell))}</t></is></c>`;
        })
        .join("");
      return `<row r="${r + 1}">${cells}</row>`;
    })
    .join("");
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>${rows}</sheetData></worksheet>`;
}

function safeSheetName(name: string, index: number): string {
  const clean = name
    .replace(/[\\/?*[\]:]/g, " ")
    .trim()
    .slice(0, 31);
  return clean || `Sheet${index + 1}`;
}

/** A real .xlsx built in the browser: no server round trip, no extra package. */
export function buildXlsx(sheets: readonly Sheet[]): Uint8Array {
  const files: Array<[string, string]> = [
    [
      "[Content_Types].xml",
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>${sheets
        .map(
          (_, i) =>
            `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`,
        )
        .join("")}</Types>`,
    ],
    [
      "_rels/.rels",
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>`,
    ],
    [
      "xl/workbook.xml",
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets>${sheets
        .map(
          (sheet, i) =>
            `<sheet name="${escapeXml(safeSheetName(sheet.name, i))}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`,
        )
        .join("")}</sheets></workbook>`,
    ],
    [
      "xl/_rels/workbook.xml.rels",
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${sheets
        .map(
          (_, i) =>
            `<Relationship Id="rId${i + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`,
        )
        .join("")}</Relationships>`,
    ],
    ...sheets.map((sheet, i): [string, string] => [
      `xl/worksheets/sheet${i + 1}.xml`,
      sheetXml(sheet),
    ]),
  ];
  return zipStore(files.map(([name, text]) => [name, new TextEncoder().encode(text)]));
}

export function downloadXlsx(fileName: string, sheets: readonly Sheet[]): void {
  const bytes = buildXlsx(sheets);
  const blob = new Blob([bytes as BlobPart], {
    type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = fileName;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 0);
}

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  return table;
})();

export function crc32(bytes: Uint8Array): number {
  let crc = 0xffffffff;
  for (const byte of bytes) crc = (CRC_TABLE[(crc ^ byte) & 0xff] ?? 0) ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

/** Uncompressed ("stored") zip, which every spreadsheet app opens. */
function zipStore(entries: ReadonlyArray<[string, Uint8Array]>): Uint8Array {
  const chunks: Uint8Array[] = [];
  const central: Uint8Array[] = [];
  let offset = 0;
  for (const [name, data] of entries) {
    const nameBytes = new TextEncoder().encode(name);
    const crc = crc32(data);
    const local = new DataView(new ArrayBuffer(30));
    local.setUint32(0, 0x04034b50, true);
    local.setUint16(4, 20, true);
    local.setUint16(8, 0, true);
    local.setUint32(14, crc, true);
    local.setUint32(18, data.length, true);
    local.setUint32(22, data.length, true);
    local.setUint16(26, nameBytes.length, true);
    chunks.push(new Uint8Array(local.buffer), nameBytes, data);
    const entry = new DataView(new ArrayBuffer(46));
    entry.setUint32(0, 0x02014b50, true);
    entry.setUint16(4, 20, true);
    entry.setUint16(6, 20, true);
    entry.setUint32(16, crc, true);
    entry.setUint32(20, data.length, true);
    entry.setUint32(24, data.length, true);
    entry.setUint16(28, nameBytes.length, true);
    entry.setUint32(42, offset, true);
    central.push(new Uint8Array(entry.buffer), nameBytes);
    offset += 30 + nameBytes.length + data.length;
  }
  const centralSize = central.reduce((sum, chunk) => sum + chunk.length, 0);
  const end = new DataView(new ArrayBuffer(22));
  end.setUint32(0, 0x06054b50, true);
  end.setUint16(8, entries.length, true);
  end.setUint16(10, entries.length, true);
  end.setUint32(12, centralSize, true);
  end.setUint32(16, offset, true);
  const all = [...chunks, ...central, new Uint8Array(end.buffer)];
  const out = new Uint8Array(all.reduce((sum, chunk) => sum + chunk.length, 0));
  let at = 0;
  for (const chunk of all) {
    out.set(chunk, at);
    at += chunk.length;
  }
  return out;
}
