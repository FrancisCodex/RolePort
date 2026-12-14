import { afterEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { mockFetch } from "@/test/mock-fetch";
import { generateStructured, resetChatGptRefusals } from "./structured";

/*
 * How many requests one call may make. Every extra request to a hosted provider is billed, so
 * these pin the limits: a cut-off reply isn't asked again, and a wrong reply gets one correction.
 */

const req = { system: "s", prompt: "p", schema: z.object({ ok: z.boolean() }) };
const hosted = { provider: "openai_compatible" as const, baseUrl: "https://api.openai.com/v1", apiKey: "k", model: "gpt", reasoningEffort: null, source: "settings" as const };
const local = { ...hosted, baseUrl: "http://localhost:11434/v1", apiKey: null };
const reply = (content: string, finish_reason = "stop") => ({ body: { choices: [{ message: { content }, finish_reason }] } });

afterEach(() => vi.unstubAllGlobals());

describe("generateStructured request limits", () => {
  it("doesn't ask a hosted model again when its reply was cut off", async () => {
    const { fn } = mockFetch(reply('{"ok":', "length"));
    await expect(generateStructured({ ...req, config: hosted })).rejects.toThrow(/cut off/);
    expect(fn).toHaveBeenCalledTimes(1);
  });

  it("gives a hosted model one correction, then stops", async () => {
    const { fn } = mockFetch(reply('{"nope":1}'));
    await expect(generateStructured({ ...req, config: hosted })).rejects.toThrow(/valid structured output/);
    expect(fn).toHaveBeenCalledTimes(2);
  });

  it("gives a local model two corrections", async () => {
    const { fn } = mockFetch(reply('{"nope":1}'));
    await expect(generateStructured({ ...req, config: local })).rejects.toThrow(/valid structured output/);
    expect(fn).toHaveBeenCalledTimes(3);
  });

  it("doesn't count a refused schema format as a try", async () => {
    const { fn } = mockFetch({ status: 400, body: "response_format json_schema not supported" }, reply('{"nope":1}'), reply('{"ok":true}'));
    await expect(generateStructured({ ...req, config: hosted })).resolves.toEqual({ ok: true });
    expect(fn).toHaveBeenCalledTimes(3);
  });

  it("doesn't retry errors like rate limits", async () => {
    const { fn } = mockFetch({ status: 429, body: "slow down" });
    await expect(generateStructured({ ...req, config: hosted })).rejects.toThrow(/429/);
    expect(fn).toHaveBeenCalledTimes(1);
  });
});

describe("ChatGPT plan", () => {
  const sse = (events: unknown[]) => ({
    body: events.map((e) => `event: x\ndata: ${JSON.stringify(e)}\n\n`).join(""),
    headers: { "content-type": "text/event-stream" },
  });
  const answer = sse([{ type: "response.output_text.delta", delta: '{"ok":true}' }, { type: "response.completed", response: {} }]);
  const refusesSchema = { status: 400, body: { error: { message: "nope", param: "text.format", code: null } } };
  const chatgpt = (model: string) => ({ provider: "chatgpt" as const, model, accessToken: async () => "t", source: "settings" as const });
  const sentSchema = (fn: ReturnType<typeof mockFetch>["fn"], call: number) => {
    const init = (fn.mock.calls[call] as unknown[] | undefined)?.[1] as RequestInit | undefined;
    return "text" in JSON.parse(String(init?.body));
  };

  it("leaves out a refused schema format for that model only", async () => {
    resetChatGptRefusals();
    const { fn } = mockFetch(refusesSchema, answer, answer, answer);
    await expect(generateStructured({ ...req, config: chatgpt("a") })).resolves.toEqual({ ok: true });
    expect([sentSchema(fn, 0), sentSchema(fn, 1)]).toEqual([true, false]);

    await generateStructured({ ...req, config: chatgpt("a") });
    expect(sentSchema(fn, 2)).toBe(false); // still remembered for model a

    await generateStructured({ ...req, config: chatgpt("b") });
    expect(sentSchema(fn, 3)).toBe(true); // model b still gets the schema
  });
});
