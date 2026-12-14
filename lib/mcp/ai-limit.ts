import type { ProviderConfig } from "@/lib/ai/settings";
import { AiLimitError } from "@/lib/ai/usage";
import { createRateLimit } from "@/lib/rate-limit";

/*
 * Requests to the user's hosted AI from agents, per user. A tool call can make several (a report
 * grades answer by answer), so this sits well above normal use, and far below an agent stuck
 * calling evaluate_job in a loop. The daily limit (lib/ai/usage.ts) applies on top.
 */
export const AGENT_AI_PER_MINUTE = 20;
const takeAi = createRateLimit({ capacity: AGENT_AI_PER_MINUTE, refillPerMinute: AGENT_AI_PER_MINUTE });

/** The user's AI for an agent's tool calls: the same config, with the per-minute limit before each request. */
export function agentAiConfig(config: ProviderConfig | null, userId: string, take = takeAi): ProviderConfig | null {
  if (!config) return null;
  const { beforeRequest } = config;
  return {
    ...config,
    beforeRequest: async () => {
      const wait = take(userId);
      if (wait > 0) {
        throw new AiLimitError(
          `Agents can ask RolePort's AI for ${AGENT_AI_PER_MINUTE} answers a minute, to protect the user's AI credit from a loop. Wait ${wait} seconds before trying again, and don't repeat work that already succeeded.`,
        );
      }
      await beforeRequest?.();
    },
  };
}
