"use client";

import { useState, useTransition } from "react";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { DEFAULT_AI_DAILY_LIMIT, MAX_AI_DAILY_LIMIT } from "@/lib/ai/usage";
import { saveAiDailyLimit } from "@/lib/client/mutations";
import { cn } from "@/lib/utils";

/**
 * Settings → AI provider → Usage: the most hosted AI requests in 24 hours. A safety net against a
 * bug or a looping agent spending the user's credit or plan; a busy day is well under the default.
 */
export function DailyLimitForm({ limit: savedLimit, used }: { limit: number | null; used: number }) {
  const [saved, setSaved] = useState(savedLimit);
  const [on, setOn] = useState(saved !== null);
  const [typed, setTyped] = useState(String(saved ?? DEFAULT_AI_DAILY_LIMIT));
  const [pending, startTransition] = useTransition();
  const [status, setStatus] = useState<{ ok: boolean; text: string } | null>(null);

  const n = Number(typed);
  const valid = Number.isInteger(n) && n >= 1 && n <= MAX_AI_DAILY_LIMIT;
  const next = on ? (valid ? n : null) : 0;
  const changed = on ? saved !== n : saved !== null;

  function save() {
    if (next === null) return setStatus({ ok: false, text: `Use a whole number from 1 to ${MAX_AI_DAILY_LIMIT.toLocaleString("en")}.` });
    setStatus(null);
    startTransition(async () => {
      const result = await saveAiDailyLimit({ limit: next });
      if (!result.ok) return setStatus({ ok: false, text: result.error });
      setSaved(next === 0 ? null : next);
      setStatus({ ok: true, text: next === 0 ? "No daily limit." : "Saved." });
    });
  }

  return (
    <div className="mt-4 flex flex-col gap-2 rounded-lg border border-border px-3 py-2.5 text-[13px]">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <label className="flex min-w-48 flex-1 items-center gap-2.5">
          <Checkbox
            checked={on}
            onCheckedChange={(v) => {
              setOn(v);
              setStatus(null);
            }}
          />
          <span>
            <span className="block font-medium">Daily limit</span>
            <span className="block text-xs text-muted">Stops RolePort&apos;s hosted AI requests if something goes wrong and keeps asking.</span>
          </span>
        </label>
        <span className={cn("flex items-center gap-2 text-xs text-muted", !on && "opacity-50")}>
          <Input
            type="number"
            min={1}
            max={MAX_AI_DAILY_LIMIT}
            step={1}
            disabled={!on}
            aria-label="Most AI requests in 24 hours"
            className="h-8 w-20 text-[13px] tabular-nums"
            value={typed}
            onChange={(e) => {
              setTyped(e.target.value);
              setStatus(null);
            }}
          />
          requests in 24 hours
        </span>
        <Button size="sm" onClick={save} disabled={pending || !changed}>
          {pending ? "Saving…" : "Save"}
        </Button>
      </div>
      <p className="text-xs text-subtle">
        {saved === null
          ? `No limit. ${used} ${used === 1 ? "request" : "requests"} in the past 24 hours.`
          : `${used} of ${saved} used in the past 24 hours. When it's reached, AI features pause and say why, and start again as the oldest requests pass 24 hours.`}
        {status && <span className={cn("ml-2", status.ok ? "text-success" : "text-danger")}>{status.text}</span>}
      </p>
    </div>
  );
}
