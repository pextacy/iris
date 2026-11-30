/**
 * Prompt templates for every AI task: Remote Config `prompt_<id>` when `prompts_version` is newer than the bundled
 * template and the remote JSON validates (same id, same output_schema, data fence placeholder present, no
 * unknown variables), otherwise the bundled spec/prompts/<id>.json. Works offline: the bundled files are part
 * of the build, and Remote Config keeps its last activated values. Rules: selectPrompt in @iris/core.
 */
import { selectPrompt, type PromptOrigin, type PromptTemplate } from "@iris/core";
import statusExtract from "@spec/prompts/status_extract.json";
import guideAnswer from "@spec/prompts/guide_answer.json";
import guideExplain from "@spec/prompts/guide_explain.json";
import triage from "@spec/prompts/triage.json";
import digest from "@spec/prompts/digest.json";
import translate from "@spec/prompts/translate.json";
import { getConfig, getRemoteString } from "./remoteConfig.ts";

export type PromptId = PromptTemplate["id"];

export const BUNDLED_PROMPTS: Readonly<Record<PromptId, PromptTemplate>> = {
  status_extract: statusExtract as unknown as PromptTemplate,
  guide_answer: guideAnswer as unknown as PromptTemplate,
  guide_explain: guideExplain as unknown as PromptTemplate,
  triage: triage as unknown as PromptTemplate,
  digest: digest as unknown as PromptTemplate,
  translate: translate as unknown as PromptTemplate,
};

export const PROMPT_IDS = Object.keys(BUNDLED_PROMPTS) as PromptId[];

/** Remote Config key holding a template. */
export function promptKey(id: PromptId): string {
  return `prompt_${id}`;
}

/** Template plus where it came from. */
export function resolvePrompt(id: PromptId): { template: PromptTemplate; origin: PromptOrigin } {
  const bundled = BUNDLED_PROMPTS[id];
  return selectPrompt(id, bundled, getConfig().prompts_version, getRemoteString(promptKey(id)));
}

/** The template to use for `id` right now (never throws; falls back to the bundled file). */
export function getPrompt(id: PromptId): PromptTemplate {
  try {
    return resolvePrompt(id).template;
  } catch {
    return BUNDLED_PROMPTS[id];
  }
}

export interface PromptsStatus {
  /** Highest bundled template version. */
  bundledVersion: string;
  /** Remote Config prompts_version. */
  remoteVersion: string;
  /** Ids currently served from Remote Config. */
  remoteIds: PromptId[];
}

export function promptsStatus(): PromptsStatus {
  const remoteIds = PROMPT_IDS.filter((id) => resolvePrompt(id).origin === "remote");
  const bundledVersion = PROMPT_IDS.map((id) => BUNDLED_PROMPTS[id].version).sort((a, b) =>
    a.localeCompare(b, undefined, { numeric: true }),
  ).at(-1)!;
  return { bundledVersion, remoteVersion: getConfig().prompts_version, remoteIds };
}
