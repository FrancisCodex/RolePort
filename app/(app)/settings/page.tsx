import path from "node:path";
import type { Metadata } from "next";
import { headers } from "next/headers";
import { Suspense } from "react";
import { BackToGuide } from "@/components/app/back-to-guide";
import { PageHeader } from "@/components/app/page-header";
import { getAiConfig, getMySettingsRow } from "@/lib/ai/config";
import { aiUsageView, NO_AI_USAGE, readAiUsage } from "@/lib/ai/usage";
import { getDb } from "@/lib/db";
import { hasPlanScope, isSignedIn, readAccount } from "@/lib/chatgpt/account";
import { getMyFollowedCompanies } from "@/lib/companies/data";
import { desktopJobSpy } from "@/lib/desktop/jobspy";
import { askForUpdate } from "@/lib/desktop/updates";
import { jobSpyUrl } from "@/lib/env";
import { isLite } from "@/lib/mode";
import { rulesOf } from "@/lib/outreach/rules";
import { getMyProfile } from "@/lib/profile/data";
import { maskSecret } from "@/lib/secret-hint";
import { decryptSecret } from "@/lib/secrets";
import { getCurrentUser } from "@/lib/session";
import { LiteSettings } from "./lite-settings";
import { SettingsView } from "./settings-view";
import { aiSettingsView } from "./view";

export const metadata: Metadata = { title: "Settings" };

const skeleton = <div className="h-96 animate-pulse rounded-xl bg-surface-3" />;

export default function SettingsPage() {
  return (
    <>
      {/* Reads the URL in the browser, so the page shell still prerenders. */}
      <Suspense>
        <BackToGuide />
      </Suspense>
      <PageHeader
        title="Settings"
        description={`Bring your own AI and job-source keys. Everything stays ${isLite ? "in this browser" : "on your server"}.`}
      />
      {isLite ? (
        <LiteSettings />
      ) : (
        <Suspense fallback={skeleton}>
          <SettingsContent />
        </Suspense>
      )}
    </>
  );
}

/** Whether the JobSpy sidecar answers, so Settings can say when it isn't running. */
async function jobSpyReachable(): Promise<boolean> {
  if (!jobSpyUrl) return false;
  try {
    const res = await fetch(`${jobSpyUrl}/health`, { signal: AbortSignal.timeout(2_000), cache: "no-store" });
    return res.ok;
  } catch {
    return false;
  }
}

/** This install's MCP address, as the browser reached it. */
async function mcpAddress(): Promise<string> {
  const h = await headers();
  const host = h.get("x-forwarded-host") ?? h.get("host") ?? "localhost:3000";
  const proto = h.get("x-forwarded-proto") ?? (/^(localhost|127\.0\.0\.1|\[::1\])(:|$)/.test(host) ? "http" : "https");
  return `${proto}://${host}/api/mcp`;
}

async function SettingsContent() {
  const showJobSpy = Boolean(jobSpyUrl);
  const user = await getCurrentUser();
  const desktop = desktopJobSpy();
  const [row, active, reachable, companies, { profile }, mcpUrl, chatgpt, appUpdate, usage] = await Promise.all([
    getMySettingsRow(),
    getAiConfig(),
    showJobSpy ? jobSpyReachable() : false,
    getMyFollowedCompanies(),
    getMyProfile(),
    mcpAddress(),
    readAccount(user.id),
    // Desktop app only (null elsewhere); a slow or missing answer just leaves the section out.
    askForUpdate("state").catch(() => null),
    // A summary that can't be read leaves the usage block out rather than failing Settings.
    getDb()
      .then((db) => readAiUsage(db, user.id))
      .catch((error) => (console.warn("[settings] couldn't read AI usage", error), NO_AI_USAGE)),
  ]);

  return (
    <SettingsView
      ai={aiSettingsView(row, decryptSecret, active, {
        signedIn: isSignedIn(chatgpt),
        email: chatgpt?.email ?? null,
        planEnabled: hasPlanScope(chatgpt),
        problem: chatgpt?.problem ?? null,
      })}
      rapidApiKeyHint={maskSecret(decryptSecret(row?.rapidApiKeyEnc))}
      companies={companies}
      countries={[profile.country, ...profile.targetCountries]}
      jobSpy={showJobSpy ? { enabled: Boolean(row?.jobspyEnabled), reachable } : null}
      desktopJobSpy={desktop && !showJobSpy ? { jobspy: desktop, enabled: Boolean(row?.jobspyEnabled) } : null}
      appUpdate={appUpdate}
      aiUsage={aiUsageView(usage, active, row?.aiDailyLimit ?? null)}
      profilePrompt={row?.profilePrompt ?? null}
      cvPrompt={row?.cvPrompt ?? null}
      coverLetterPrompt={row?.coverLetterPrompt ?? null}
      answerPrompt={row?.answerPrompt ?? null}
      interviewPrompt={row?.interviewPrompt ?? null}
      emailPrompt={row?.emailPrompt ?? null}
      followUpRules={rulesOf(row?.followUpRules)}
      mcp={{
        access: row?.mcpAccess ?? null,
        writer: row?.mcpWriter ?? "auto",
        usage: row?.mcpUsage ?? "balanced",
        hasAi: active !== null,
        url: mcpUrl,
        bridgePath: path.join(process.cwd(), "scripts", "mcp-stdio.mjs").replace(/\\/g, "/"),
      }}
      dataNote={
        process.env.DATABASE_URL
          ? "Your profile, jobs and applications are stored in the Postgres database set in DATABASE_URL."
          : "Your profile, jobs and applications are stored on this computer in the .data folder. Delete it to start over."
      }
      keyNote="API keys are encrypted before they're saved and are never sent back to your browser. Your CV is only sent to the AI provider you choose."
    />
  );
}
