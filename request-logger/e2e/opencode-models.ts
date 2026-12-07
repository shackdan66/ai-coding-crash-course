/**
 * opencode-models.ts — checks every model the OpenCode setup text names
 * against OpenCode's current online model list. The OpenCode recipes do not
 * download that list; see "OpenCode's model list" in README.md for why.
 *
 *     npm run request-logger:opencode-models
 */

import path from "node:path";
import { fileURLToPath } from "node:url";
import { agentProviders, resolveChoice } from "../agents";

/** Where the pinned OpenCode downloads its model list (OPENCODE_MODELS_URL unset). */
export const OPENCODE_MODELS_URL = "https://models.opencode.ai/api.json";

/** The part of OpenCode's model list this check reads. */
export type ModelList = Record<
  string,
  { models?: Record<string, { status?: string }> }
>;

/** OpenCode disables deprecated models, and hides alpha ones by default. */
const UNUSABLE = new Set(["deprecated", "alpha"]);

/**
 * One message per model the setup names that OpenCode will not run: not in
 * the list, or marked deprecated or alpha. Empty when every model is fine.
 */
export function findOpencodeModelProblems(
  setupBody: string,
  list: ModelList
): string[] {
  const config = JSON.parse(setupBody) as Record<string, unknown>;
  const named = (["model", "small_model"] as const).filter(
    (key) => typeof config[key] === "string"
  );
  if (named.length === 0) return ["the setup names no model or small_model"];

  return named.flatMap((key) => {
    const ref = config[key] as string;
    const parsed = parseModelRef(ref);
    const entry = parsed && list[parsed.provider]?.models?.[parsed.model];
    if (!entry) return [`${key} "${ref}" is not in OpenCode's model list`];
    if (entry.status && UNUSABLE.has(entry.status))
      return [
        `${key} "${ref}" is marked ${entry.status} in OpenCode's model list`,
      ];
    return [];
  });
}

/**
 * "provider/model", split at the first slash only: a model id may hold a
 * slash of its own ("openrouter/openai/gpt-x").
 */
function parseModelRef(
  ref: string
): { provider: string; model: string } | undefined {
  const slash = ref.indexOf("/");
  if (slash <= 0) return undefined;
  return { provider: ref.slice(0, slash), model: ref.slice(slash + 1) };
}

async function main(): Promise<void> {
  const response = await fetch(OPENCODE_MODELS_URL, {
    signal: AbortSignal.timeout(30_000),
  });
  if (!response.ok)
    throw new Error(`${OPENCODE_MODELS_URL} answered ${response.status}`);
  const list = (await response.json()) as ModelList;

  let failed = false;
  let checked = 0;
  for (const provider of agentProviders("opencode")) {
    // The setup text exactly as the banner prints it. The port only fills
    // in the base URL, which this check does not read.
    const resolved = resolveChoice(
      { agent: "opencode", provider: provider.id },
      { port: 8080, platform: process.platform }
    );
    if (resolved.kind !== "target")
      throw new Error(`opencode/${provider.id} resolves to ${resolved.kind}`);
    for (const file of resolved.setup) {
      checked++;
      const problems = findOpencodeModelProblems(file.body, list);
      for (const problem of problems)
        console.log(`  FAIL  opencode/${provider.id}: ${problem}`);
      if (problems.length === 0)
        console.log(`  PASS  opencode/${provider.id}: every model is usable`);
      failed ||= problems.length > 0;
    }
  }
  if (checked === 0) {
    console.log("  FAIL  found no OpenCode setup file to check");
    process.exitCode = 1;
  } else if (failed) {
    console.log(
      `\nChange the model names in the OpenCode setup text (request-logger/agents.ts) to models listed in ${OPENCODE_MODELS_URL}.`
    );
    process.exitCode = 1;
  }
}

// Run only as a script, not when the unit test imports it.
const isMain =
  path.resolve(process.argv[1] ?? "") === fileURLToPath(import.meta.url);
if (isMain) {
  main().catch((err) => {
    console.error(err);
    process.exitCode = 1;
  });
}
