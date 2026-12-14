import { describe, expect, it, vi } from "vitest";
import { AiLimitError } from "@/lib/ai/usage";
import { createRateLimit } from "@/lib/rate-limit";
import { AGENT_AI_PER_MINUTE, agentAiConfig } from "./ai-limit";

describe("agentAiConfig", () => {
  const config = { provider: "anthropic" as const, apiKey: "k", model: "claude", source: "settings" as const };

  it("allows a burst, then stops an agent that keeps asking", async () => {
    const take = createRateLimit({ capacity: AGENT_AI_PER_MINUTE, refillPerMinute: AGENT_AI_PER_MINUTE });
    const daily = vi.fn(async () => {});
    const limited = agentAiConfig({ ...config, beforeRequest: daily }, "u1", take)!;
    for (let i = 0; i < AGENT_AI_PER_MINUTE; i++) await limited.beforeRequest!();
    await expect(limited.beforeRequest!()).rejects.toBeInstanceOf(AiLimitError);
    expect(daily).toHaveBeenCalledTimes(AGENT_AI_PER_MINUTE); // the daily limit still applies on top

    // Another user has their own allowance.
    await expect(agentAiConfig(config, "u2", take)!.beforeRequest!()).resolves.toBeUndefined();
  });

  it("passes no AI through as none", () => {
    expect(agentAiConfig(null, "u1")).toBeNull();
  });
});
