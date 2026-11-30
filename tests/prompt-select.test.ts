import { describe, expect, it } from "vitest";
import {
  compareGuidesVersion,
  compareGuidesVersions,
  compareVersions,
  isNewerVersion,
  renderPrompt,
  selectPrompt,
  validRemotePrompt,
  type PromptTemplate,
} from "@iris/core";
import guideAnswer from "../spec/prompts/guide_answer.json";
import guideExplain from "../spec/prompts/guide_explain.json";
import translate from "../spec/prompts/translate.json";

const BUNDLED = guideAnswer as unknown as PromptTemplate;

function remote(overrides: Record<string, unknown> = {}): string {
  return JSON.stringify({ ...BUNDLED, version: "2", system: "New system rules. Output JSON only.", ...overrides });
}

describe("compareVersions", () => {
  it("compares dotted numbers numerically", () => {
    expect(compareVersions("2", "1")).toBe(1);
    expect(compareVersions("1.10", "1.9")).toBe(1);
    expect(compareVersions("1.0", "1")).toBe(0);
    expect(compareVersions("01", "1")).toBe(0);
    expect(compareVersions("1", "1.0.1")).toBe(-1);
    expect(compareVersions("99999999999999999999", "99999999999999999998")).toBe(1);
  });

  it("never treats malformed versions as newer", () => {
    expect(compareVersions("v2", "1")).toBeNull();
    expect(compareVersions("", "1")).toBeNull();
    expect(isNewerVersion("2-beta", "1")).toBe(false);
    expect(isNewerVersion("2", "1")).toBe(true);
  });
});

describe("selectPrompt (Remote Config prompt_<id>)", () => {
  it("uses the bundled template when prompts_version is not newer", () => {
    expect(selectPrompt("guide_answer", BUNDLED, "1", remote()).origin).toBe("bundled");
    expect(selectPrompt("guide_answer", BUNDLED, "0.9", remote()).origin).toBe("bundled");
    expect(selectPrompt("guide_answer", BUNDLED, "abc", remote()).origin).toBe("bundled");
  });

  it("uses the bundled template when the remote key is empty", () => {
    expect(selectPrompt("guide_answer", BUNDLED, "2", null).template).toBe(BUNDLED);
    expect(selectPrompt("guide_answer", BUNDLED, "2", "").template).toBe(BUNDLED);
  });

  it("uses a valid newer remote template and keeps the bundled schema", () => {
    const r = selectPrompt("guide_answer", BUNDLED, "2", remote());
    expect(r.origin).toBe("remote");
    expect(r.template.system).toBe("New system rules. Output JSON only.");
    expect(r.template.output_schema).toEqual(BUNDLED.output_schema);
    // Still renders with the same variables and keeps data fenced.
    const out = renderPrompt(r.template, { lang: "en", not_in_guide: "x", question: "q", passages: "[a] b" });
    expect(out.user).toContain("<<<DATA name=question>>>");
  });

  it.each([
    ["not JSON", "{oops"],
    ["array", "[]"],
    ["other id", remote({ id: "translate" })],
    ["blank system", remote({ system: "  " })],
    ["data placeholder in system", remote({ system: "Rules {{data:question}}" })],
    ["no data fence in user template", remote({ user_template: "Question: {{lang}}" })],
    ["unknown data variable", remote({ user_template: "{{data:question}} {{data:secrets}}" })],
    ["unknown plain variable", remote({ user_template: "{{data:question}} {{api_key}}" })],
    ["changed output schema", remote({ output_schema: { type: "object", properties: {} } })],
    ["missing output schema", remote({ output_schema: undefined })],
  ])("rejects a remote template with %s", (_label, text) => {
    const r = selectPrompt("guide_answer", BUNDLED, "2", text);
    expect(r.origin).toBe("bundled");
    expect(r.template).toBe(BUNDLED);
  });

  it("accepts a parsed object as well as JSON text", () => {
    expect(validRemotePrompt("translate", { ...(translate as object), system: "Translate faithfully." }, translate as unknown as PromptTemplate)).not.toBeNull();
    expect(validRemotePrompt("guide_explain", JSON.parse(JSON.stringify(guideExplain)), guideExplain as unknown as PromptTemplate)).not.toBeNull();
  });
});

describe("guides_version notice", () => {
  it("compares the bundled pack with Remote Config", () => {
    expect(compareGuidesVersion("2026.11.18", "2026.11.18")).toEqual({ kind: "current", version: "2026.11.18" });
    expect(compareGuidesVersion("2026.11.18", " 2026.12.01 ")).toEqual({ kind: "differs", bundled: "2026.11.18", latest: "2026.12.01" });
    expect(compareGuidesVersion("", "2026.12.01")).toEqual({ kind: "unknown" });
    expect(compareGuidesVersion("2026.11.18", null)).toEqual({ kind: "unknown" });
  });

  it("reports the first differing pack among several", () => {
    expect(compareGuidesVersions(["2026.11.18", "2026.11.18"], "2026.11.18").kind).toBe("current");
    expect(compareGuidesVersions(["2026.11.18", "2026.10.01"], "2026.11.18")).toEqual({
      kind: "differs",
      bundled: "2026.10.01",
      latest: "2026.11.18",
    });
    expect(compareGuidesVersions([undefined], "x").kind).toBe("unknown");
  });
});
