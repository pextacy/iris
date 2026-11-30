import { describe, expect, it } from "vitest";
import { encodeStatus } from "@iris/core";
import { OFFLINE_STATUS_LANGS, statusLinesIn } from "./statusI18n.ts";

const enc = encodeStatus({ state: "H", people: 2, building: 2, needs: ["W", "E"], t: "2026-11-30T21:06:00Z", name: "Ayse" });
const code = enc.ok ? enc.code : "";

describe("offline status translation", () => {
  it("covers at least 20 languages", () => {
    expect(OFFLINE_STATUS_LANGS.size).toBeGreaterThanOrEqual(20);
  });
  it("renders the same code in many languages without a model", () => {
    expect(statusLinesIn(`msg ${code}`, "de")).toEqual(["Ayse: braucht Hilfe, 2 Personen, Gebäude eingestürzt, braucht: Wasser, Rettung"]);
    expect(statusLinesIn(code, "ar")[0]).toContain("بحاجة إلى مساعدة");
    expect(statusLinesIn(code, "ja")[0]).toBe("Ayse: 助けが必要、2人、建物が倒壊、必要：水、救助");
    expect(statusLinesIn(code, "en")[0]).toContain("needs help");
  });
  it("returns nothing for languages without a table or text without codes", () => {
    expect(statusLinesIn(code, "sw")).toEqual([]);
    expect(statusLinesIn("hello", "de")).toEqual([]);
  });
});
