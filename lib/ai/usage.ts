import { and, count, desc, eq, gte, lt, sql, sum } from "drizzle-orm";
import * as schema from "@/lib/db/schema";
import type { AnyDb } from "@/lib/db/types";
import { isLocalUrl } from "./local-server";

/*
 * How much RolePort has used hosted AI (Claude, a ChatGPT plan, OpenAI, OpenRouter, Groq…), for
 * Settings → AI provider. Providers don't tell apps how much of a plan or budget is left, so this
 * counts RolePort's own requests: lib/ai/structured.ts reports each finished one through the
 * config's `onUsage`, which the server (lib/ai/config.ts) and the lite edition attach. Local
 * models (Ollama, LM Studio) aren't counted: they cost nothing. Shared by both editions.
 */

/** What a request was for. Shown in Settings with TASK_LABELS. */
export type AiTask =
  | "evaluate"
  | "tailor-cv"
  | "cover-letter"
  | "answer"
  | "email"
  | "interview"
  | "cv-import"
  | "paste-job"
  | "other";

export const TASK_LABELS: Record<AiTask, string> = {
  evaluate: "Job evaluations",
  "tailor-cv": "Tailored CVs",
  "cover-letter": "Cover letters",
  answer: "Application answers",
  email: "Emails",
  interview: "Interview Coach",
  "cv-import": "CV imports",
  "paste-job": "Pasted jobs",
  other: "Other",
};

/** One finished request, as lib/ai/structured.ts reports it. Tokens are summed over its retries. */
export type AiUsageEntry = {
  task: AiTask;
  /** "anthropic", "chatgpt", or the OpenAI-compatible server's host. */
  provider: string;
  model: string;
  inputTokens: number | null;
  outputTokens: number | null;
};

export type AiUsageRecorder = (entry: AiUsageEntry) => void;

const KEEP_DAYS = 90;
const DAY_MS = 24 * 60 * 60 * 1000;

/** The provider as stored: the host for OpenAI-compatible servers, so OpenAI, OpenRouter and Groq stay apart. */
export function usageProvider(config: { provider: string; baseUrl?: string }): string {
  if (config.provider !== "openai_compatible" || !config.baseUrl) return config.provider;
  try {
    return new URL(config.baseUrl).host;
  } catch {
    return "custom";
  }
}

const PROVIDER_NAMES: Record<string, string> = {
  anthropic: "Claude",
  chatgpt: "ChatGPT plan",
  "api.openai.com": "OpenAI",
  "openrouter.ai": "OpenRouter",
  "api.groq.com": "Groq",
};

export const providerName = (provider: string) => PROVIDER_NAMES[provider] ?? provider;

/** Saves one request and drops what's older than 90 days. */
export async function recordAiUsage(db: AnyDb, userId: string, entry: AiUsageEntry): Promise<void> {
  await db.insert(schema.aiUsage).values({ userId, ...entry });
  await db.delete(schema.aiUsage).where(and(eq(schema.aiUsage.userId, userId), lt(schema.aiUsage.createdAt, new Date(Date.now() - KEEP_DAYS * DAY_MS))));
}

export type AiUsagePeriod = {
  requests: number;
  /** Null when no request in the period reported tokens. */
  inputTokens: number | null;
  outputTokens: number | null;
};

export type AiUsageSummary = {
  today: AiUsagePeriod;
  week: AiUsagePeriod;
  month: AiUsagePeriod;
  /** The past 7 days by task, most first. */
  byTask: { task: AiTask; label: string; requests: number }[];
  /** The past 30 days by provider and model, most first. */
  byModel: { provider: string; providerName: string; model: string; requests: number }[];
  last: Date | null;
};

const num = (v: unknown) => (v === null || v === undefined ? null : Number(v));

async function period(db: AnyDb, userId: string, since: Date): Promise<AiUsagePeriod> {
  const [row] = await db
    .select({ requests: count(), inputTokens: sum(schema.aiUsage.inputTokens), outputTokens: sum(schema.aiUsage.outputTokens) })
    .from(schema.aiUsage)
    .where(and(eq(schema.aiUsage.userId, userId), gte(schema.aiUsage.createdAt, since)));
  return { requests: Number(row?.requests ?? 0), inputTokens: num(row?.inputTokens), outputTokens: num(row?.outputTokens) };
}

const NO_PERIOD: AiUsagePeriod = { requests: 0, inputTokens: null, outputTokens: null };

/** An empty summary, for when it can't be read. */
export const NO_AI_USAGE: AiUsageSummary = { today: NO_PERIOD, week: NO_PERIOD, month: NO_PERIOD, byTask: [], byModel: [], last: null };

/** Today (since local midnight on the server or browser), the past 7 days and the past 30 days. */
export async function readAiUsage(db: AnyDb, userId: string, now = new Date()): Promise<AiUsageSummary> {
  const midnight = new Date(now);
  midnight.setHours(0, 0, 0, 0);
  const weekAgo = new Date(now.getTime() - 7 * DAY_MS);
  const monthAgo = new Date(now.getTime() - 30 * DAY_MS);
  const mine = eq(schema.aiUsage.userId, userId);

  const [today, week, month, tasks, models, [last]] = await Promise.all([
    period(db, userId, midnight),
    period(db, userId, weekAgo),
    period(db, userId, monthAgo),
    db
      .select({ task: schema.aiUsage.task, requests: count() })
      .from(schema.aiUsage)
      .where(and(mine, gte(schema.aiUsage.createdAt, weekAgo)))
      .groupBy(schema.aiUsage.task)
      .orderBy(desc(count())),
    db
      .select({ provider: schema.aiUsage.provider, model: schema.aiUsage.model, requests: count() })
      .from(schema.aiUsage)
      .where(and(mine, gte(schema.aiUsage.createdAt, monthAgo)))
      .groupBy(schema.aiUsage.provider, schema.aiUsage.model)
      .orderBy(desc(count())),
    db.select({ at: sql<Date>`max(${schema.aiUsage.createdAt})` }).from(schema.aiUsage).where(mine),
  ]);

  return {
    today,
    week,
    month,
    byTask: tasks.map((t) => {
      const task = (t.task in TASK_LABELS ? t.task : "other") as AiTask;
      return { task, label: TASK_LABELS[task], requests: Number(t.requests) };
    }),
    byModel: models.map((m) => ({ provider: m.provider, providerName: providerName(m.provider), model: m.model, requests: Number(m.requests) })),
    last: last?.at ? new Date(last.at) : null,
  };
}

/** What Settings shows: the summary, plus the hosted provider in use (null with a local model or none). */
export type AiUsageView = Omit<AiUsageSummary, "last"> & {
  last: string | null;
  current: { provider: string; providerName: string; model: string } | null;
};

/** `active` is the provider in use; a local model (or none) shows as no current provider. */
export function aiUsageView(summary: AiUsageSummary, active: { provider: string; baseUrl?: string; model: string } | null): AiUsageView {
  const hosted = active && active.provider !== "agent" && !(active.provider === "openai_compatible" && active.baseUrl && isLocalUrl(active.baseUrl));
  const current = hosted ? active : null;
  const provider = current && usageProvider(current);
  return {
    ...summary,
    last: summary.last?.toISOString() ?? null,
    current: current && provider ? { provider, providerName: providerName(provider), model: current.model } : null,
  };
}
