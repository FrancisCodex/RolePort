import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import { beforeAll, describe, expect, it, vi } from "vitest";
import { LOCAL_USER } from "@/lib/db/local-user";
import * as schema from "@/lib/db/schema";
import type { AnyDb } from "@/lib/db/types";
import { generateStructured } from "./structured";
import { AiLimitError, aiUsageView, dailyLimitCheck, dailyLimitOf, DEFAULT_AI_DAILY_LIMIT, NO_AI_USAGE, readAiUsage, recordAiUsage, usageProvider, type AiUsageEntry } from "./usage";

const DAY = 24 * 60 * 60 * 1000;
let db: AnyDb;

beforeAll(async () => {
  const pg = drizzle(new PGlite(), { schema });
  await migrate(pg, { migrationsFolder: "drizzle" });
  await pg.insert(schema.user).values(LOCAL_USER);
  db = pg as unknown as AnyDb;
});

const entry = (over: Partial<AiUsageEntry> = {}): AiUsageEntry => ({
  task: "evaluate",
  provider: "chatgpt",
  model: "gpt-5.5",
  inputTokens: null,
  outputTokens: null,
  ...over,
});

describe("AI usage", () => {
  it("counts today, the past 7 and 30 days, by feature and by model, and drops rows past 90 days", async () => {
    const now = new Date();
    const at = (daysAgo: number) => new Date(now.getTime() - daysAgo * DAY);
    await db.insert(schema.aiUsage).values([
      { userId: LOCAL_USER.id, ...entry({ inputTokens: 1000, outputTokens: 200 }), createdAt: now },
      { userId: LOCAL_USER.id, ...entry({ task: "tailor-cv" }), createdAt: at(3) },
      { userId: LOCAL_USER.id, ...entry({ provider: "api.openai.com", model: "gpt-5.4-mini" }), createdAt: at(10) },
      { userId: LOCAL_USER.id, ...entry(), createdAt: at(100) },
    ]);
    // Recording another request also clears out the 100-day-old one.
    await recordAiUsage(db, LOCAL_USER.id, entry({ task: "interview", inputTokens: 500, outputTokens: 50 }));

    const usage = await readAiUsage(db, LOCAL_USER.id, now);
    expect(usage.today.requests).toBe(2);
    expect(usage.week.requests).toBe(3);
    expect(usage.month.requests).toBe(4);
    expect(usage.today.inputTokens).toBe(1500);
    expect(usage.today.outputTokens).toBe(250);
    expect(usage.byTask.map((t) => [t.label, t.requests])).toEqual(expect.arrayContaining([["Job evaluations", 1], ["Tailored CVs", 1]]));
    expect(usage.byModel[0]).toMatchObject({ providerName: "ChatGPT plan", model: "gpt-5.5", requests: 3 });
    expect(usage.byModel).toContainEqual(expect.objectContaining({ providerName: "OpenAI", requests: 1 }));

    const all = await db.select().from(schema.aiUsage);
    expect(all).toHaveLength(4);
  });

  it("names OpenAI-compatible providers by host and treats local servers as no current provider", () => {
    expect(usageProvider({ provider: "openai_compatible", baseUrl: "https://openrouter.ai/api/v1" })).toBe("openrouter.ai");
    expect(usageProvider({ provider: "anthropic" })).toBe("anthropic");
    const empty = NO_AI_USAGE;
    expect(aiUsageView(empty, { provider: "openai_compatible", baseUrl: "http://localhost:11434/v1", model: "gemma4:12b" }).current).toBeNull();
    expect(aiUsageView(empty, { provider: "anthropic", model: "claude-opus-5-5" }).current).toMatchObject({ providerName: "Claude" });
  });

  it("reports hosted requests with their tokens, and leaves local models and Test connection out", async () => {
    const reply = { choices: [{ message: { content: '{"ok":true}' }, finish_reason: "stop" }], usage: { prompt_tokens: 40, completion_tokens: 6 } };
    const fetchMock = vi.spyOn(globalThis, "fetch").mockImplementation(async () => new Response(JSON.stringify(reply), { status: 200 }));
    const { z } = await import("zod");
    const req = { system: "s", prompt: "p", schema: z.object({ ok: z.boolean() }), task: "email" as const };
    const onUsage = vi.fn();
    const hosted = { provider: "openai_compatible" as const, baseUrl: "https://api.groq.com/openai/v1", apiKey: "k", model: "llama", reasoningEffort: null, source: "settings" as const };

    await generateStructured({ ...req, config: { ...hosted, onUsage } });
    expect(onUsage).toHaveBeenCalledWith({ task: "email", provider: "api.groq.com", model: "llama", inputTokens: 40, outputTokens: 6 });

    onUsage.mockClear();
    await generateStructured({ ...req, config: { ...hosted, baseUrl: "http://127.0.0.1:11434/v1", onUsage } });
    expect(onUsage).not.toHaveBeenCalled();

    // No onUsage (as for Test connection): nothing to report to, and the call still works.
    await expect(generateStructured({ ...req, config: hosted })).resolves.toEqual({ ok: true });
    fetchMock.mockRestore();
  });
});

describe("daily limit", () => {
  it("uses the default when unset, and none at 0", () => {
    expect(dailyLimitOf(null)).toBe(DEFAULT_AI_DAILY_LIMIT);
    expect(dailyLimitOf(0)).toBeNull();
    expect(dailyLimitOf(50)).toBe(50);
    expect(dailyLimitCheck(async () => db, LOCAL_USER.id, null)).toBeUndefined();
  });

  it("stops hosted requests at the limit, before anything is sent", async () => {
    // Whatever the earlier tests left in the past 24 hours is the limit, so the next request is over it.
    const used = (await readAiUsage(db, LOCAL_USER.id)).pastDay;
    const check = dailyLimitCheck(async () => db, LOCAL_USER.id, used)!;
    await expect(check()).rejects.toBeInstanceOf(AiLimitError);
    await expect(dailyLimitCheck(async () => db, LOCAL_USER.id, used + 1)!()).resolves.toBeUndefined();

    const fetchMock = vi.spyOn(globalThis, "fetch");
    const { z } = await import("zod");
    const req = { system: "s", prompt: "p", schema: z.object({ ok: z.boolean() }) };
    const hosted = { provider: "openai_compatible" as const, baseUrl: "https://api.groq.com/openai/v1", apiKey: "k", model: "llama", reasoningEffort: null, source: "settings" as const };
    await expect(generateStructured({ ...req, config: { ...hosted, beforeRequest: check } })).rejects.toBeInstanceOf(AiLimitError);
    expect(fetchMock).not.toHaveBeenCalled();
    fetchMock.mockRestore();
  });

  it("doesn't limit local models", async () => {
    const reply = { choices: [{ message: { content: '{"ok":true}' }, finish_reason: "stop" }] };
    const fetchMock = vi.spyOn(globalThis, "fetch").mockImplementation(async () => new Response(JSON.stringify(reply), { status: 200 }));
    const { z } = await import("zod");
    const beforeRequest = vi.fn(async () => {
      throw new AiLimitError("over");
    });
    const local = { provider: "openai_compatible" as const, baseUrl: "http://localhost:11434/v1", apiKey: null, model: "gemma", reasoningEffort: null, source: "settings" as const };
    await expect(generateStructured({ system: "s", prompt: "p", schema: z.object({ ok: z.boolean() }), config: { ...local, beforeRequest } })).resolves.toEqual({ ok: true });
    expect(beforeRequest).not.toHaveBeenCalled();
    fetchMock.mockRestore();
  });
});
