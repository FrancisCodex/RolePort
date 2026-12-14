import { ExternalLink } from "lucide-react";
import { USAGE_SETTINGS_URL } from "@/lib/ai/responses-stream";
import type { AiUsagePeriod, AiUsageView } from "@/lib/ai/usage";
import { DailyLimitForm } from "./daily-limit-form";

/*
 * Settings → AI provider: how much RolePort has used a hosted provider (lib/ai/usage.ts).
 * Providers don't tell apps how much of a plan or credit is left, so this is RolePort's own
 * count, with a link to where the provider shows the rest. Hidden with a local model and no
 * hosted use in the past 30 days.
 */

const compact = new Intl.NumberFormat("en", { notation: "compact", maximumFractionDigits: 1 });

function tokens(p: AiUsagePeriod): string | null {
  if (p.inputTokens === null && p.outputTokens === null) return null;
  return `${compact.format((p.inputTokens ?? 0) + (p.outputTokens ?? 0))} tokens`;
}

const requests = (n: number) => `${n} ${n === 1 ? "request" : "requests"}`;

function Stat({ label, period }: { label: string; period: AiUsagePeriod }) {
  const t = tokens(period);
  return (
    <div className="rounded-lg border border-border bg-surface-2/50 px-3 py-2.5">
      <p className="text-xs text-muted">{label}</p>
      <p className="mt-0.5 text-lg font-semibold tabular-nums">{period.requests}</p>
      <p className="text-xs text-subtle tabular-nums">{t ?? (period.requests === 1 ? "request" : "requests")}</p>
    </div>
  );
}

export function AiUsage({ usage }: { usage: AiUsageView }) {
  if (!usage.current && usage.month.requests === 0) return null;
  const onChatGpt = usage.current?.provider === "chatgpt";

  return (
    <section aria-labelledby="ai-usage-title" className="mt-6 border-t border-border pt-5">
      <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
        <h3 id="ai-usage-title" className="text-sm font-medium">
          Usage
        </h3>
        {usage.current && (
          <p className="text-xs text-muted">
            Now using <span className="font-medium text-fg">{usage.current.providerName}</span> · <span className="font-mono">{usage.current.model}</span>
          </p>
        )}
      </div>
      <p className="mt-1 text-[13px] text-muted">
        RolePort&apos;s own AI requests to hosted providers. Local models aren&apos;t counted.{" "}
        {onChatGpt ? (
          <>
            OpenAI doesn&apos;t tell apps how much of your plan is left: ChatGPT&apos;s usage settings show that, and let you set a weekly limit
            for RolePort.{" "}
            <a href={USAGE_SETTINGS_URL} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 font-medium text-brand-ink hover:underline">
              Manage usage <ExternalLink className="size-3" />
            </a>
          </>
        ) : (
          <>Providers don&apos;t tell apps how much credit is left: your provider&apos;s dashboard shows that.</>
        )}
      </p>

      <div className="mt-3 grid grid-cols-3 gap-2">
        <Stat label="Today" period={usage.today} />
        <Stat label="Past 7 days" period={usage.week} />
        <Stat label="Past 30 days" period={usage.month} />
      </div>

      {(usage.byTask.length > 0 || usage.byModel.length > 0) && (
        <div className="mt-3 grid gap-3 text-[13px] sm:grid-cols-2">
          {usage.byTask.length > 0 && (
            <div>
              <p className="text-xs text-muted">Past 7 days, by feature</p>
              <ul className="mt-1 divide-y divide-border">
                {usage.byTask.map((t) => (
                  <li key={t.task} className="flex justify-between gap-3 py-1">
                    <span>{t.label}</span>
                    <span className="text-muted tabular-nums">{t.requests}</span>
                  </li>
                ))}
              </ul>
            </div>
          )}
          {usage.byModel.length > 0 && (
            <div>
              <p className="text-xs text-muted">Past 30 days, by model</p>
              <ul className="mt-1 divide-y divide-border">
                {usage.byModel.map((m) => (
                  <li key={`${m.provider}/${m.model}`} className="flex justify-between gap-3 py-1">
                    <span className="min-w-0 truncate">
                      {m.providerName} · <span className="font-mono text-xs">{m.model}</span>
                    </span>
                    <span className="shrink-0 text-muted tabular-nums">{requests(m.requests)}</span>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>
      )}
      {usage.month.requests === 0 && <p className="mt-2 text-xs text-subtle">No AI requests in the past 30 days yet.</p>}
      <DailyLimitForm limit={usage.dailyLimit} used={usage.pastDay} />
    </section>
  );
}
