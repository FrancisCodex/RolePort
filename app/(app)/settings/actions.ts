"use server";

import { refresh } from "next/cache";
import { headers } from "next/headers";
import { z } from "zod";
import { generateStructured, listModels } from "@/lib/ai/client";
import { aiConfigFor, getMySettingsRow } from "@/lib/ai/config";
import { AI_PRESETS } from "@/lib/ai/presets";
import { aiDailyLimitSchema } from "@/lib/ai/usage";
import { aiInput, aiSettingsValues, checkBaseUrl, CONNECTION_TEST, resolveAiInput, type AiSettingsInput } from "@/lib/ai/settings";
import { exportBackup } from "@/lib/backup/export";
import { chatGptAccessToken, ensureAccount, hasPlanScope, isSignedIn, readAccount, savePending, signOut } from "@/lib/chatgpt/account";
import { listChatGptModels, startSignIn, type ChatGptModel } from "@/lib/chatgpt/oauth";
import { importErrorMessage, readBackupForm } from "@/lib/backup/form";
import { importBackup, type ImportSummary } from "@/lib/backup/import";
import { deleteFollowedCompany, insertFollowedCompany, insertStarterCompanies, TOO_MANY_COMPANIES } from "@/lib/companies/queries";
import { resolveCompany } from "@/lib/companies/resolve";
import { starterKeysSchema } from "@/lib/companies/starters";
import { getDb } from "@/lib/db";
import { isDesktop } from "@/lib/desktop/bridge";
import { desktopJobSpy, downloadJobSpy, jobSpyAddress, removeJobSpy } from "@/lib/desktop/jobspy";
import { jobSpyUrl } from "@/lib/env";
import { agentPromptsOn, hashMcpToken, newMcpToken, type McpAccess } from "@/lib/mcp/access";
import type { Result } from "@/lib/result";
import { decryptSecret, encryptSecret } from "@/lib/secrets";
import { getCurrentUser } from "@/lib/session";
import { readSettings, writeSettings } from "@/lib/settings/queries";

export type { AiSettingsInput };

/** Form input → provider config, reusing the saved key when the field was left blank. */
async function resolve(input: AiSettingsInput) {
  const saved = await getMySettingsRow();
  return resolveAiInput(input, decryptSecret(saved?.aiApiKeyEnc));
}

function errorMessage(error: unknown) {
  if (error instanceof Error) {
    if (/fetch failed|ECONNREFUSED|ENOTFOUND/i.test(error.message + String((error as { cause?: unknown }).cause))) {
      return "Couldn't reach the server. Is it running, and is the base URL right?";
    }
    return error.message;
  }
  return "Something went wrong.";
}

export async function saveAiSettings(raw: AiSettingsInput): Promise<Result> {
  const user = await getCurrentUser();
  const parsed = aiInput.safeParse(raw);
  if (!parsed.success) return { ok: false, error: "Some settings are invalid." };
  try {
    const { config, apiKey } = await resolve(parsed.data);
    if (!config.model) return { ok: false, error: "Choose a model." };
    await writeSettings(await getDb(), user.id, aiSettingsValues(parsed.data.preset, config, apiKey ? encryptSecret(apiKey) : null));
    refresh();
    return { ok: true, data: undefined };
  } catch (error) {
    return { ok: false, error: errorMessage(error) };
  }
}

export async function turnOffAi(): Promise<Result> {
  const user = await getCurrentUser();
  await writeSettings(await getDb(), user.id, { aiProvider: null, aiApiKeyEnc: null });
  refresh();
  return { ok: true, data: undefined };
}

export async function testAiConnection(raw: AiSettingsInput): Promise<Result<{ ms: number; reply: string }>> {
  await getCurrentUser();
  const parsed = aiInput.safeParse(raw);
  if (!parsed.success) return { ok: false, error: "Some settings are invalid." };
  try {
    const { config } = await resolve(parsed.data);
    if (!config.model) return { ok: false, error: "Choose a model first." };
    const started = Date.now();
    const result = await generateStructured({ ...CONNECTION_TEST, config });
    return { ok: true, data: { ms: Date.now() - started, reply: result.reply } };
  } catch (error) {
    return { ok: false, error: errorMessage(error) };
  }
}

export async function fetchModels(raw: AiSettingsInput): Promise<Result<string[]>> {
  await getCurrentUser();
  const parsed = aiInput.safeParse(raw);
  if (!parsed.success) return { ok: false, error: "Some settings are invalid." };
  try {
    const preset = AI_PRESETS[parsed.data.preset as keyof typeof AI_PRESETS];
    const saved = await getMySettingsRow();
    const apiKey = parsed.data.clearApiKey ? null : parsed.data.apiKey || decryptSecret(saved?.aiApiKeyEnc);
    const models = await listModels({
      provider: preset.provider,
      baseUrl: preset.provider === "openai_compatible" ? checkBaseUrl(parsed.data.baseUrl || preset.baseUrl) : null,
      apiKey,
    });
    return { ok: true, data: models };
  } catch (error) {
    return { ok: false, error: errorMessage(error) };
  }
}

/* Sign in with ChatGPT ------------------------------------------------------ */

const LOOPBACK = /^(localhost|127\.0\.0\.1|\[::1\])$/;

/**
 * Starts "Continue with ChatGPT": returns OpenAI's sign-in address for the browser to open.
 * OpenAI sends the browser back to 127.0.0.1 on this port, which only reaches RolePort from a
 * browser on the computer it runs on.
 */
export async function startChatGptSignIn(raw: { consent?: boolean } = {}): Promise<Result<{ url: string; inBrowser: boolean }>> {
  const user = await getCurrentUser();
  const h = await headers();
  const host = h.get("host") ?? "";
  let address: URL;
  try {
    address = new URL(`http://${host}`);
  } catch {
    return { ok: false, error: "Couldn't tell which address RolePort was opened at." };
  }
  const port = address.port || "80";
  if (!LOOPBACK.test(address.hostname)) {
    return {
      ok: false,
      error: `Sign in with ChatGPT works from a browser on the computer RolePort runs on. Open http://localhost:${port}/settings there and try again.`,
    };
  }
  const account = await ensureAccount(user.id);
  const { url, pending } = startSignIn({
    hostId: account.hostId,
    port,
    returnTo: `http://${address.host}`,
    clientId: account.clientId,
    idTokenHint: decryptSecret(account.idTokenEnc),
    email: account.email,
    consent: Boolean(raw.consent),
  });
  await savePending(user.id, pending);
  // The desktop app opens OpenAI's page in the normal browser (desktop/main.mjs), and the result comes back to its window.
  return { ok: true, data: { url, inBrowser: isDesktop } };
}

/** Signs out of ChatGPT; `confirmed` is false when OpenAI couldn't be told, so the user can disconnect RolePort in ChatGPT instead. */
export async function signOutChatGpt(): Promise<Result<{ confirmed: boolean }>> {
  const user = await getCurrentUser();
  const confirmed = await signOut(user.id);
  refresh();
  return { ok: true, data: { confirmed } };
}

export async function fetchChatGptModels(): Promise<Result<ChatGptModel[]>> {
  const user = await getCurrentUser();
  try {
    return { ok: true, data: await listChatGptModels(await chatGptAccessToken(user.id)) };
  } catch (error) {
    return { ok: false, error: errorMessage(error) };
  }
}

export async function saveChatGptModel(raw: { model: string }): Promise<Result> {
  const user = await getCurrentUser();
  const input = z.object({ model: z.string().trim().min(1).max(200) }).safeParse(raw);
  if (!input.success) return { ok: false, error: "Choose a model." };
  const account = await readAccount(user.id);
  if (!isSignedIn(account) || !hasPlanScope(account)) return { ok: false, error: "Sign in with ChatGPT first." };
  await writeSettings(await getDb(), user.id, { aiProvider: "chatgpt", aiPreset: "chatgpt", aiModel: input.data.model, aiBaseUrl: null, aiReasoningEffort: null });
  refresh();
  return { ok: true, data: undefined };
}

export async function testChatGpt(raw: { model: string }): Promise<Result<{ ms: number; reply: string }>> {
  const user = await getCurrentUser();
  const input = z.object({ model: z.string().trim().min(1).max(200) }).safeParse(raw);
  if (!input.success) return { ok: false, error: "Choose a model first." };
  try {
    const started = Date.now();
    const result = await generateStructured({
      ...CONNECTION_TEST,
      config: { provider: "chatgpt", model: input.data.model, accessToken: () => chatGptAccessToken(user.id), source: "settings" },
    });
    return { ok: true, data: { ms: Date.now() - started, reply: result.reply } };
  } catch (error) {
    return { ok: false, error: errorMessage(error) };
  }
}

/* Companies you follow ------------------------------------------------------ */

export async function followCompany(raw: { url: string; name?: string }): Promise<Result<{ id: string; name: string; openJobs: number }>> {
  const user = await getCurrentUser();
  const resolved = await resolveCompany(raw);
  if (!resolved.ok) return resolved;
  const { ats, slug, name, careersUrl, openJobs } = resolved.data;
  const row = await insertFollowedCompany(await getDb(), user.id, { ats, slug, name, careersUrl });
  if (!row) return { ok: false, error: TOO_MANY_COMPANIES };
  refresh();
  return { ok: true, data: { id: row.id, name, openJobs } };
}

export async function unfollowCompany(raw: { id: string }): Promise<Result> {
  const user = await getCurrentUser();
  const input = z.object({ id: z.string().min(1).max(100) }).safeParse(raw);
  if (!input.success) return { ok: false, error: "Invalid company." };
  await deleteFollowedCompany(await getDb(), user.id, input.data.id);
  refresh();
  return { ok: true, data: undefined };
}

/** Follows companies from the starter lists, by key; only listed companies are accepted. */
export async function followStarterCompanies(raw: { keys: string[] }): Promise<Result<{ added: string[]; full: boolean }>> {
  const user = await getCurrentUser();
  const input = starterKeysSchema.safeParse(raw);
  if (!input.success) return { ok: false, error: "Invalid companies." };
  const result = await insertStarterCompanies(await getDb(), user.id, input.data.keys);
  refresh();
  return { ok: true, data: result };
}

export async function saveRapidApiKey(raw: { apiKey: string | null; clear: boolean }): Promise<Result> {
  const user = await getCurrentUser();
  const input = z.object({ apiKey: z.string().trim().max(200).nullable(), clear: z.boolean() }).safeParse(raw);
  if (!input.success) return { ok: false, error: "Invalid key." };
  if (!input.data.clear && !input.data.apiKey) return { ok: false, error: "Paste your RapidAPI key." };
  const value = input.data.clear ? null : encryptSecret(input.data.apiKey!);
  await writeSettings(await getDb(), user.id, { rapidApiKeyEnc: value });
  refresh();
  return { ok: true, data: undefined };
}

/** Settings → AI provider → Usage: the most hosted AI requests in 24 hours (0 turns the limit off). */
export async function saveAiDailyLimit(raw: { limit: number }): Promise<Result> {
  const user = await getCurrentUser();
  const input = aiDailyLimitSchema.safeParse(raw.limit);
  if (!input.success) return { ok: false, error: input.error.issues[0]?.message ?? "Invalid limit." };
  await writeSettings(await getDb(), user.id, { aiDailyLimit: input.data });
  refresh();
  return { ok: true, data: undefined };
}

export async function saveJobSpyEnabled(raw: { enabled: boolean }): Promise<Result> {
  const user = await getCurrentUser();
  const input = z.object({ enabled: z.boolean() }).safeParse(raw);
  if (!input.success) return { ok: false, error: "Invalid setting." };
  // The JobSpy boards need the sidecar running next to this install, or the desktop app's own copy.
  if (input.data.enabled && !jobSpyUrl && !desktopJobSpy()?.downloaded) {
    return { ok: false, error: "Start the JobSpy service and set JOBSPY_URL first." };
  }
  await writeSettings(await getDb(), user.id, { jobspyEnabled: input.data.enabled });
  refresh();
  return { ok: true, data: undefined };
}

/** Desktop app: downloads JobSpy (after the user agreed in Settings), checks that it starts, and turns the boards on. */
export async function downloadDesktopJobSpy(): Promise<Result> {
  const user = await getCurrentUser();
  try {
    await downloadJobSpy();
    if (!(await jobSpyAddress())) return { ok: false, error: "JobSpy was downloaded but didn't start. Try again, or remove it and download it again." };
    await writeSettings(await getDb(), user.id, { jobspyEnabled: true });
    refresh();
    return { ok: true, data: undefined };
  } catch (error) {
    return { ok: false, error: errorMessage(error) };
  }
}

/** Desktop app: stops JobSpy, deletes the file and turns the boards off. */
export async function removeDesktopJobSpy(): Promise<Result> {
  const user = await getCurrentUser();
  await writeSettings(await getDb(), user.id, { jobspyEnabled: false });
  refresh();
  try {
    await removeJobSpy();
  } catch {
    return { ok: false, error: "JobSpy is off, but its file couldn't be deleted yet. Try Remove again in a moment." };
  }
  return { ok: true, data: undefined };
}

/* Backups ------------------------------------------------------------------- */

// Server actions accept bodies up to 6 MB (next.config.ts).
const MAX_BACKUP_BYTES = 5 * 1024 * 1024;

/** The current user's data as a backup file's text. */
export async function exportData(): Promise<Result<string>> {
  const user = await getCurrentUser();
  return { ok: true, data: JSON.stringify(await exportBackup(await getDb(), user)) };
}

export async function importData(formData: FormData): Promise<Result<ImportSummary>> {
  const user = await getCurrentUser();
  const read = await readBackupForm(formData, MAX_BACKUP_BYTES);
  if (!read.ok) return read;
  try {
    const summary = await importBackup(await getDb(), user.id, read.data.backup, read.data.mode);
    refresh();
    return { ok: true, data: summary };
  } catch (error) {
    return { ok: false, error: importErrorMessage(error) };
  }
}

/* MCP server ---------------------------------------------------------------- */

/**
 * Turn the MCP server on (read only, or read and change) or off. Turning it on for the first
 * time makes a token, returned once; turning it off forgets the token.
 */
export async function saveMcpAccess(raw: { access: McpAccess | null }): Promise<Result<{ token: string | null }>> {
  const user = await getCurrentUser();
  const input = z.object({ access: z.enum(["read", "write"]).nullable() }).safeParse(raw);
  if (!input.success) return { ok: false, error: "Invalid setting." };
  const db = await getDb();
  const { access } = input.data;
  if (!access) {
    await writeSettings(db, user.id, { mcpAccess: null, mcpTokenHash: null });
    refresh();
    return { ok: true, data: { token: null } };
  }
  const saved = await readSettings(db, user.id);
  const token = saved?.mcpTokenHash ? null : newMcpToken();
  await writeSettings(db, user.id, { mcpAccess: access, ...(token && { mcpTokenHash: hashMcpToken(token) }) });
  refresh();
  return { ok: true, data: { token } };
}

/** A new token; agents set up with the old one stop working. */
export async function regenerateMcpToken(): Promise<Result<{ token: string }>> {
  const user = await getCurrentUser();
  const db = await getDb();
  if (!(await readSettings(db, user.id))?.mcpAccess) return { ok: false, error: "Turn the MCP server on first." };
  const token = newMcpToken();
  await writeSettings(db, user.id, { mcpTokenHash: hashMcpToken(token) });
  return { ok: true, data: { token } };
}

/** Who writes when an agent asks (RolePort's AI or the agent), and how much the agent should spend on it. */
export async function saveMcpPreferences(raw: { writer: "auto" | "roleport" | "agent"; usage: "low" | "balanced" | "best" }): Promise<Result> {
  const user = await getCurrentUser();
  const input = z.object({ writer: z.enum(["auto", "roleport", "agent"]), usage: z.enum(["low", "balanced", "best"]) }).safeParse(raw);
  if (!input.success) return { ok: false, error: "Invalid setting." };
  const { writer, usage } = input.data;
  await writeSettings(await getDb(), user.id, { mcpWriter: writer === "auto" ? null : writer, mcpUsage: usage === "balanced" ? null : usage });
  refresh();
  return { ok: true, data: undefined };
}

/**
 * Whether to offer copy-paste requests for an AI agent where a feature needs AI
 * (components/app/agent-prompt.tsx): the MCP server is on and may change things, and the agent
 * is the one writing (RolePort has no AI of its own, or Settings says the agent always writes).
 */
export async function getAgentPromptsMode(): Promise<boolean> {
  const row = await getMySettingsRow();
  return agentPromptsOn(row, aiConfigFor(row) !== null);
}
