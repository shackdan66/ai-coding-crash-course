import type { Recipe } from "../driver";
import { npmTool } from "../install";

const VERSION = "1.19.5";

/** Use the pinned version's built-in model list: see "OpenCode's model list" in README.md. */
const NO_MODELS_FETCH = { OPENCODE_DISABLE_MODELS_FETCH: "1" };

/** OpenCode on the Anthropic route, with the opencode.json the banner prints. */
export const opencode: Recipe = {
  name: "opencode/anthropic",
  choice: { agent: "opencode", provider: "anthropic" },
  install: () => npmTool("opencode", "opencode-ai", VERSION),
  env: ({ key }) => ({ ANTHROPIC_API_KEY: key, ...NO_MODELS_FETCH }),
  promptArgs: (prompt) => ["run", prompt],
  modelPath: /^\/v1\/messages$/,
};

/** OpenCode on the OpenAI API key route (Responses API). */
export const opencodeOpenAI: Recipe = {
  ...opencode,
  name: "opencode/openai",
  choice: { agent: "opencode", provider: "openai" },
  env: ({ key }) => ({ OPENAI_API_KEY: key, ...NO_MODELS_FETCH }),
  modelPath: /^\/v1\/(responses|chat\/completions)$/,
};
