/**
 * Volunteer corrections of duplicate groups on the desk (local only, nothing is sent):
 *  - "Merge into…": a message (or the whole group it heads) joins another incident group;
 *  - "Not a duplicate": a member leaves its group and gets its own label back.
 * Edits are an ordered list applied on top of the triage result, so a new triage run simply starts clean.
 *
 * Safety rule (same as core groupDuplicates): a group head always carries the most urgent label of the group,
 * so merging a rescue request into another incident never hides it behind an info / supplies head; edits never
 * lower a head's label.
 *
 * Also builds the "one row per incident group" export (head + count).
 */
import { ruleTriage, type TriageItem, type TriageLabel } from "@iris/core";
import { csvCell, type DeskRow } from "./exportFile.ts";

export type GroupEdit = { op: "merge"; id: string; into: string } | { op: "separate"; id: string };

/** A triage item after volunteer group edits. */
export interface EditedItem extends TriageItem {
  /** True when a volunteer edit changed this item's group. */
  groupEdited?: boolean;
}

const URGENCY: readonly TriageLabel[] = ["rescue", "medical", "supplies", "info"];

function moreUrgent(a: TriageLabel, b: TriageLabel): TriageLabel {
  const ia = URGENCY.indexOf(a);
  const ib = URGENCY.indexOf(b);
  if (ia < 0) return b;
  if (ib < 0) return a;
  return ia <= ib ? a : b;
}

/**
 * Apply `edits` in order. `overrides` are the volunteer's label corrections (they count as the message's own
 * label). Returns new objects; input is not mutated. Unknown ids and no-op edits are ignored.
 */
export function applyGroupEdits(
  items: readonly TriageItem[],
  edits: readonly GroupEdit[],
  overrides: Readonly<Record<string, TriageLabel>> = {},
): EditedItem[] {
  const list: EditedItem[] = items.map((it) => ({ ...it }));
  if (edits.length === 0) return list;
  const byId = new Map(list.map((it) => [it.id, it]));
  /** Own (non-duplicate) label of each message: volunteer override, else triage label, else keyword rules. */
  const own = new Map<string, TriageLabel>();
  const ownLabel = (it: EditedItem): TriageLabel => {
    const o = overrides[it.id];
    if (o && o !== "duplicate") return o;
    const cached = own.get(it.id);
    if (cached) return cached;
    const l = it.label !== "duplicate" ? it.label : ruleTriage({ id: it.id, text: it.text }).label;
    const v = l === "duplicate" ? "info" : l;
    own.set(it.id, v);
    return v;
  };
  for (const it of list) if (it.label !== "duplicate") own.set(it.id, it.label);

  const headOf = (it: EditedItem): string => it.groupId ?? it.id;
  const membersOf = (head: string) => list.filter((x) => x.groupId === head && x.id !== head);
  const tidyHead = (head: string) => {
    const h = byId.get(head);
    if (h && h.groupId === head && membersOf(head).length === 0) delete h.groupId;
  };

  for (const e of edits) {
    const x = byId.get(e.id);
    if (!x) continue;
    if (e.op === "separate") {
      if (!x.duplicateOf && !(x.groupId && x.groupId !== x.id)) continue;
      const oldHead = x.groupId;
      x.label = ownLabel(x);
      delete x.duplicateOf;
      delete x.groupId;
      x.groupEdited = true;
      if (oldHead) tidyHead(oldHead);
      continue;
    }
    const t = byId.get(e.into);
    if (!t) continue;
    const target = headOf(t);
    const from = headOf(x);
    if (target === from) continue;
    const head = byId.get(target);
    if (!head) continue;
    // A head moves with its whole group; a member or singleton moves alone.
    const moving = x.groupId === x.id ? [x, ...membersOf(x.id)] : [x];
    let label = head.label === "duplicate" ? ownLabel(head) : head.label;
    // A moved head's own label already carries its group's urgency (core escalates heads).
    for (const m of moving) {
      label = moreUrgent(label, ownLabel(m));
      m.label = "duplicate";
      m.duplicateOf = target;
      m.groupId = target;
      m.groupEdited = true;
    }
    head.groupId = target;
    head.label = label;
    if (from !== x.id) tidyHead(from);
  }
  return list;
}

/** One exported row per incident group (a head with its duplicates, or a single message). */
export interface IncidentRow {
  head: DeskRow;
  /** Messages in the group including the head. */
  count: number;
  memberIds: string[];
  /** Most urgent label in the group (volunteer labels included). */
  label: TriageLabel;
}

export function incidentGroups(rows: readonly DeskRow[]): IncidentRow[] {
  const out = new Map<string, IncidentRow>();
  const eff = (r: DeskRow): TriageLabel => r.volunteerLabel ?? r.label;
  for (const r of rows) {
    const key = r.groupId ?? r.id;
    if (r.id === key) out.set(key, { head: r, count: 1, memberIds: [], label: eff(r) });
  }
  for (const r of rows) {
    const key = r.groupId ?? r.id;
    if (r.id === key) continue;
    const g = out.get(key);
    if (!g) {
      out.set(r.id, { head: r, count: 1, memberIds: [], label: eff(r) });
      continue;
    }
    g.count++;
    g.memberIds.push(r.id);
    const l = eff(r);
    if (l !== "duplicate") g.label = moreUrgent(g.label, l);
  }
  return [...out.values()].sort((a, b) => a.head.index - b.head.index);
}

const GROUP_COLUMNS = ["index", "id", "label", "count", "member_ids", "source", "people", "address", "summary", "sender", "time", "text"] as const;

export function groupsToCsv(groups: readonly IncidentRow[]): string {
  const lines = [GROUP_COLUMNS.join(",")];
  for (const g of groups) {
    const h = g.head;
    const vals: Record<(typeof GROUP_COLUMNS)[number], string> = {
      index: String(h.index),
      id: h.id,
      label: g.label,
      count: String(g.count),
      member_ids: g.memberIds.join(" "),
      source: h.source,
      people: h.people === undefined ? "" : String(h.people),
      address: h.address ?? "",
      summary: h.summary ?? "",
      sender: h.sender ?? "",
      time: h.time ?? "",
      text: h.text,
    };
    lines.push(GROUP_COLUMNS.map((c) => csvCell(vals[c])).join(","));
  }
  return "﻿" + lines.join("\r\n") + "\r\n";
}
