import { describe, expect, it } from "vitest";
import { findOpencodeModelProblems } from "./opencode-models";

const setup = (model: string, small: string) =>
  [
    "{",
    '  "$schema": "https://opencode.ai/config.json",',
    `  "model": "${model}",`,
    `  "small_model": "${small}",`,
    '  "provider": {}',
    "}",
  ].join("\n");

const LIST = {
  anthropic: {
    models: {
      "claude-current": {},
      "claude-old": { status: "deprecated" },
      "claude-next": { status: "alpha" },
      "claude-beta": { status: "beta" },
    },
  },
};

describe("findOpencodeModelProblems", () => {
  it("finds nothing when both models are in the list", () => {
    expect(
      findOpencodeModelProblems(
        setup("anthropic/claude-current", "anthropic/claude-beta"),
        LIST
      )
    ).toEqual([]);
  });

  it("names a model the list does not have", () => {
    expect(
      findOpencodeModelProblems(
        setup("anthropic/claude-gone", "anthropic/claude-current"),
        LIST
      )
    ).toEqual([
      'model "anthropic/claude-gone" is not in OpenCode\'s model list',
    ]);
  });

  it("names a model whose provider the list does not have", () => {
    expect(
      findOpencodeModelProblems(
        setup("acme/thing", "anthropic/claude-current"),
        LIST
      )
    ).toEqual(['model "acme/thing" is not in OpenCode\'s model list']);
  });

  it("names deprecated and alpha models, which OpenCode will not run", () => {
    expect(
      findOpencodeModelProblems(
        setup("anthropic/claude-old", "anthropic/claude-next"),
        LIST
      )
    ).toEqual([
      'model "anthropic/claude-old" is marked deprecated in OpenCode\'s model list',
      'small_model "anthropic/claude-next" is marked alpha in OpenCode\'s model list',
    ]);
  });

  it("keeps the slash in a model id that has one of its own", () => {
    const list = {
      openrouter: { models: { "openai/gpt-x": {} } },
    };
    expect(
      findOpencodeModelProblems(
        setup("openrouter/openai/gpt-x", "openrouter/openai/gpt-x"),
        list
      )
    ).toEqual([]);
  });

  it("says so when the setup names no model at all", () => {
    expect(findOpencodeModelProblems('{ "provider": {} }', LIST)).toEqual([
      "the setup names no model or small_model",
    ]);
  });
});
