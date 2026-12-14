import { z } from "zod";
import type * as schema from "@/lib/db/schema";
import { AI_PRESET_IDS, AI_PRESETS } from "./presets";
import type { AiRequestCheck, AiUsageRecorder } from "./usage";

/*
 * AI provider settings without storage or secrets handling, shared by the server
 * (lib/ai/config.ts, settings actions) and the lite edition in the browser.
 */

export const DEFAULT_ANTHROPIC_MODEL = "claude-opus-5-5";

/**
 * `onUsage`, when set, hears about each finished request to a hosted provider (lib/ai/usage.ts),
 * and `beforeRequest` can stop one before it's sent (the daily limit). The saved config has them;
 * "Test connection" and the AI agent don't, so those aren't counted or limited.
 */
export type AiConfig = (
  | { provider: "anthropic"; apiKey: string; model: string; source: "settings" | "env" }
  | {
      provider: "openai_compatible";
      baseUrl: string;
      apiKey: string | null;
      model: string;
      /** Sent as reasoning_effort when set (e.g. "none" makes local thinking models much faster). */
      reasoningEffort: string | null;
      source: "settings" | "env";
    }
  | ChatGptConfig
  | AgentConfig
) & { onUsage?: AiUsageRecorder; beforeRequest?: AiRequestCheck };

/**
 * The user's ChatGPT plan (Sign in with ChatGPT, lib/chatgpt), self-hosted only. `accessToken`
 * returns a fresh token, renewing it when needed, so the config never holds an expired one.
 */
export type ChatGptConfig = { provider: "chatgpt"; model: string; accessToken: () => Promise<string>; source: "settings" };

/**
 * The user's own AI agent writes instead of a provider (lib/mcp). Without `answer`, a model call
 * stops with an AgentBrief holding the request; with it, the answer is checked against the
 * call's schema and used as the model's reply, so every check after the call still runs.
 */
export type AgentConfig = { provider: "agent"; model: string; answer?: unknown; source: "agent" };

/** A provider RolePort calls itself: what Settings saves and lists models for. */
export type ProviderConfig = Exclude<AiConfig, AgentConfig>;

export type UserSettingsRow = typeof schema.userSettings.$inferSelect;

/** The provider chosen in Settings, or null. `readSecret` turns a stored key back into plain text. */
export function aiConfigFromRow(row: UserSettingsRow | null, readSecret: (stored: string | null | undefined) => string | null): ProviderConfig | null {
  if (row?.aiProvider === "anthropic") {
    const apiKey = readSecret(row.aiApiKeyEnc);
    if (apiKey) return { provider: "anthropic", apiKey, model: row.aiModel || DEFAULT_ANTHROPIC_MODEL, source: "settings" };
  }
  if (row?.aiProvider === "openai_compatible" && row.aiBaseUrl && row.aiModel) {
    return {
      provider: "openai_compatible",
      baseUrl: row.aiBaseUrl,
      apiKey: readSecret(row.aiApiKeyEnc),
      model: row.aiModel,
      reasoningEffort: row.aiReasoningEffort,
      source: "settings",
    };
  }
  return null;
}

/** Short human label, e.g. "Ollama · gemma4:12b". */
export function describeAiConfig(config: AiConfig): string {
  if (config.provider === "anthropic") return `Claude · ${config.model}`;
  if (config.provider === "agent") return config.model;
  if (config.provider === "chatgpt") return `ChatGPT plan · ${config.model}`;
  const host = (() => {
    try {
      return new URL(config.baseUrl).host;
    } catch {
      return config.baseUrl;
    }
  })();
  const name = host.startsWith("localhost:11434") || host.startsWith("127.0.0.1:11434") ? "Ollama" : host;
  return `${name} · ${config.model}`;
}

/* -------------------------------------------------------------------------- */
/* Settings form input                                                        */
/* -------------------------------------------------------------------------- */

export const aiInput = z.object({
  preset: z.enum(AI_PRESET_IDS as [string, ...string[]]),
  baseUrl: z.string().trim().max(300).nullable(),
  model: z.string().trim().max(200),
  /** null keeps the saved key; "" with clearApiKey removes it. */
  apiKey: z.string().trim().max(500).nullable(),
  clearApiKey: z.boolean(),
  reasoningEffort: z.enum(["none", "low", "medium", "high"]).nullable(),
});
export type AiSettingsInput = z.infer<typeof aiInput>;

/**
 * Only http(s). Local addresses are fine: RolePort runs on the user's own computer or in their
 * browser, and that's where Ollama and LM Studio live.
 */
export function checkBaseUrl(raw: string | null): string | null {
  if (!raw) return null;
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new Error("Base URL isn't a valid URL.");
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") throw new Error("Base URL must start with http:// or https://");
  return url.toString().replace(/\/+$/, "");
}

/** Turn form input into a provider config, reusing `savedKey` when the key field was left blank. */
export function resolveAiInput(input: AiSettingsInput, savedKey: string | null): { config: ProviderConfig; apiKey: string | null } {
  const preset = AI_PRESETS[input.preset as keyof typeof AI_PRESETS];
  const apiKey = input.clearApiKey ? null : input.apiKey || savedKey;
  const model = input.model || preset.defaultModel;

  if (preset.provider === "anthropic") {
    if (!apiKey) throw new Error("Add your Anthropic API key.");
    return { config: { provider: "anthropic", apiKey, model: model || DEFAULT_ANTHROPIC_MODEL, source: "settings" }, apiKey };
  }

  const baseUrl = checkBaseUrl(input.baseUrl || preset.baseUrl);
  if (!baseUrl) throw new Error("Add the server's base URL.");
  if (preset.needsKey && !apiKey) throw new Error(`Add your ${preset.label} API key.`);
  return {
    config: { provider: "openai_compatible", baseUrl, apiKey, model, reasoningEffort: input.reasoningEffort, source: "settings" },
    apiKey,
  };
}

/** The small call "Test connection" makes, on the server and in the lite edition. */
export const CONNECTION_TEST = {
  system: "You are a connection check for a job search app.",
  prompt: 'Say hello to a job seeker in the Philippines in at most six words. Put it in the "reply" field.',
  schema: z.object({ reply: z.string() }),
  effort: "low" as const,
};

/** The `user_settings` columns for a resolved provider. `storedKey` is the key as stored: encrypted (server) or encoded (lite). */
export function aiSettingsValues(preset: string, config: ProviderConfig, storedKey: string | null) {
  return {
    aiProvider: config.provider,
    aiPreset: preset,
    aiBaseUrl: config.provider === "openai_compatible" ? config.baseUrl : null,
    aiModel: config.model,
    aiApiKeyEnc: storedKey,
    aiReasoningEffort: config.provider === "openai_compatible" ? config.reasoningEffort : null,
  };
}
