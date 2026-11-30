import { describe, expect, it } from "vitest";
import type { TriageItem } from "@iris/core";
import { applyGroupEdits, incidentGroups } from "./groups.ts";
import type { DeskRow } from "./exportFile.ts";

const base: TriageItem[] = [
  { id: "a", text: "Need water at the school", label: "supplies", groupId: "a", source: "rules" },
  { id: "b", text: "Need water at the school please", label: "duplicate", duplicateOf: "a", groupId: "a", source: "rules" },
  { id: "c", text: "Info: roads closed", label: "info", source: "rules" },
  { id: "d", text: "Trapped under rubble, Ataturk St 5", label: "rescue", source: "rules" },
];

describe("applyGroupEdits", () => {
  it("merges a singleton into another group and escalates the head (rescue never hidden)", () => {
    const out = applyGroupEdits(base, [{ op: "merge", id: "d", into: "c" }]);
    const byId = Object.fromEntries(out.map((x) => [x.id, x]));
    expect(byId.d).toMatchObject({ label: "duplicate", duplicateOf: "c", groupId: "c", groupEdited: true });
    expect(byId.c).toMatchObject({ label: "rescue", groupId: "c" });
    expect(base[3]!.label).toBe("rescue"); // input untouched
  });

  it("merging into a member resolves to that member's head; a head moves with its group", () => {
    const out = applyGroupEdits(base, [{ op: "merge", id: "a", into: "d" }]);
    const byId = Object.fromEntries(out.map((x) => [x.id, x]));
    expect(byId.a).toMatchObject({ label: "duplicate", duplicateOf: "d", groupId: "d" });
    expect(byId.b).toMatchObject({ duplicateOf: "d", groupId: "d" });
    expect(byId.d).toMatchObject({ label: "rescue", groupId: "d" });
    const again = applyGroupEdits(base, [{ op: "merge", id: "c", into: "b" }]);
    expect(again.find((x) => x.id === "c")).toMatchObject({ duplicateOf: "a" });
  });

  it("'not a duplicate' restores the member's own label and dissolves an empty group", () => {
    const out = applyGroupEdits(base, [{ op: "separate", id: "b" }]);
    const byId = Object.fromEntries(out.map((x) => [x.id, x]));
    expect(byId.b!.duplicateOf).toBeUndefined();
    expect(byId.b!.groupId).toBeUndefined();
    expect(byId.b!.label).toBe("supplies");
    expect(byId.a!.groupId).toBeUndefined();
    expect(byId.a!.label).toBe("supplies");
  });

  it("uses the volunteer's label as the message's own label and ignores no-ops", () => {
    const out = applyGroupEdits(base, [
      { op: "merge", id: "b", into: "a" },
      { op: "separate", id: "c" },
      { op: "merge", id: "zz", into: "a" },
      { op: "merge", id: "c", into: "a" },
    ], { c: "medical" });
    expect(out.find((x) => x.id === "a")!.label).toBe("medical");
  });
});

describe("incidentGroups", () => {
  it("one row per group with count, members and the most urgent label", () => {
    const rows: DeskRow[] = applyGroupEdits(base, [{ op: "merge", id: "d", into: "c" }]).map((x, i) => ({ ...x, index: i + 1 }));
    const g = incidentGroups(rows);
    expect(g.map((x) => [x.head.id, x.count, x.label, x.memberIds])).toEqual([
      ["a", 2, "supplies", ["b"]],
      ["c", 2, "rescue", ["d"]],
    ]);
  });
});
