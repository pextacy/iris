/**
 * Local export of the triaged list (CSV / JSON). Files are built in the browser and saved with a download
 * link: nothing is uploaded.
 */
import type { TriageItem } from "@iris/core";

export interface DeskRow extends TriageItem {
  /** Original order (1-based) in the import. */
  index: number;
  sender?: string;
  time?: string;
  /** Label set by the volunteer, overriding the triage label. */
  volunteerLabel?: TriageItem["label"];
  /** True when a volunteer merged / separated this message's group. */
  groupEdited?: boolean;
}

const COLUMNS = [
  "index",
  "id",
  "label",
  "volunteer_label",
  "source",
  "people",
  "address",
  "group_id",
  "duplicate_of",
  "summary",
  "sender",
  "time",
  "text",
] as const;

function rowValues(r: DeskRow): Record<(typeof COLUMNS)[number], string> {
  return {
    index: String(r.index),
    id: r.id,
    label: r.label,
    volunteer_label: r.volunteerLabel ?? "",
    source: r.source,
    people: r.people === undefined ? "" : String(r.people),
    address: r.address ?? "",
    group_id: r.groupId ?? "",
    duplicate_of: r.duplicateOf ?? "",
    summary: r.summary ?? "",
    sender: r.sender ?? "",
    time: r.time ?? "",
    text: r.text,
  };
}

/** Quote a CSV cell; neutralise spreadsheet formulas (=, +, -, @, tab, CR) from message text. */
export function csvCell(value: string): string {
  let v = value;
  if (/^[=+\-@\t\r]/u.test(v)) v = `'${v}`;
  return /[",\r\n;]/u.test(v) ? `"${v.replace(/"/g, '""')}"` : v;
}

export function toCsv(rows: readonly DeskRow[]): string {
  const lines = [COLUMNS.join(",")];
  for (const r of rows) {
    const vals = rowValues(r);
    lines.push(COLUMNS.map((c) => csvCell(vals[c])).join(","));
  }
  // BOM so spreadsheet apps read Turkish characters as UTF-8.
  return "﻿" + lines.join("\r\n") + "\r\n";
}

export function toJson(rows: readonly DeskRow[]): string {
  const items = rows.map((r) => {
    const v = rowValues(r);
    return {
      index: r.index,
      id: r.id,
      label: r.volunteerLabel ?? r.label,
      triageLabel: r.label,
      ...(r.volunteerLabel ? { volunteerLabel: r.volunteerLabel } : {}),
      source: r.source,
      ...(r.people !== undefined ? { people: r.people } : {}),
      ...(v.address ? { address: v.address } : {}),
      ...(v.group_id ? { groupId: v.group_id } : {}),
      ...(v.duplicate_of ? { duplicateOf: v.duplicate_of } : {}),
      ...(v.summary ? { summary: v.summary } : {}),
      ...(v.sender ? { sender: v.sender } : {}),
      ...(v.time ? { time: v.time } : {}),
      text: r.text,
    };
  });
  return JSON.stringify({ generator: "Iris volunteer desk", exportedAt: new Date().toISOString(), items }, null, 2);
}

function stamp(d = new Date()): string {
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}`;
}

/** Save text as a local file via a temporary object URL. */
export function downloadText(content: string, kind: "csv" | "json"): void {
  const type = kind === "csv" ? "text/csv;charset=utf-8" : "application/json;charset=utf-8";
  const blob = new Blob([content], { type });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = `iris-desk-${stamp()}.${kind}`;
  a.rel = "noopener";
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
