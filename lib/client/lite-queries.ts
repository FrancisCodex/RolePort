import { eq, min } from "drizzle-orm";
import { toAppliedItems, toApplicationData, type AppliedItem, type ApplicationData } from "@/app/(app)/applied/view-data";
import { toHomeData } from "@/app/(app)/home/home-data";
import type { HomeData } from "@/app/(app)/home/home-view";
import type { ResultsData } from "@/app/(app)/jobs/results-view";
import type { BoardCard } from "@/app/(app)/pipeline/board";
import { toBoardCards } from "@/app/(app)/pipeline/cards";
import type { AiSettingsView } from "@/app/(app)/settings/ai-settings-form";
import { aiSettingsView } from "@/app/(app)/settings/view";
import { toOnboardingData } from "@/app/(onboarding)/welcome/onboarding-data";
import type { OnboardingData } from "@/app/(onboarding)/welcome/onboarding-flow";
import { aiConfigFromRow } from "@/lib/ai/settings";
import { aiUsageView, NO_AI_USAGE, readAiUsage, type AiUsageView } from "@/lib/ai/usage";
import { readCvPage, type CvPageData } from "@/lib/cv/tailor";
import { readLetterPage, type LetterPageData } from "@/lib/letter/letter";
import { readInterview, readInterviewList, readInterviewProgress, readInterviewSetup } from "@/lib/interview/sessions";
import type { InterviewListItem, InterviewPageData, InterviewProgress, InterviewSetupData } from "@/lib/interview/types";
import { readQuestionsPage } from "@/lib/questions/questions";
import { readOutreachPage, readOutreachSummary } from "@/lib/outreach/outreach";
import type { OutreachPageData } from "@/lib/outreach/view";
import { rulesOf, type FollowUpRules } from "@/lib/outreach/rules";
import type { QuestionsData } from "@/lib/questions/types";
import { getBrowserDb, type BrowserDb } from "@/lib/db/browser";
import { LOCAL_USER } from "@/lib/db/local-user";
import * as schema from "@/lib/db/schema";
import { readApplication, readApplications } from "@/lib/jobs/applications";
import { readDashboard } from "@/lib/jobs/dashboard";
import {
  countEvaluatedJobs,
  countSavedJobs,
  readEvaluatedJobs,
  readSavedJobs,
  readFitMatches,
  readJob,
  readJobsByIds,
  readTrackedJobs,
  sortJobs,
  toListItem,
  type JobListItem,
} from "@/lib/jobs/queries";
import type { JobSort, ParsedEvaluated } from "@/lib/jobs/search-params";
import { sourceCredit } from "@/lib/jobs/sources/credits";
import { followedCompanyView, readFollowedCompanies, type FollowedCompanyView } from "@/lib/companies/queries";
import { readOnboarding, readProfile, readProfilePrompt, type ProfileView } from "@/lib/profile/queries";
import { maskSecret } from "@/lib/secret-hint";
import { readSettings } from "@/lib/settings/queries";
import { readKey } from "./lite-keys";

/*
 * Reads for the lite edition's pages, against the browser database. Load with import()
 * so PGlite stays out of the first bundle. Each returns the props its page's view takes.
 */

/** Whether an AI provider is set up in this browser (AI calls run from the browser in lite). */
async function aiEnabled(db: BrowserDb): Promise<boolean> {
  return aiConfigFromRow(await readSettings(db, LOCAL_USER.id), readKey) !== null;
}

export async function me(db: BrowserDb) {
  const [user] = await db.select({ id: schema.user.id, name: schema.user.name }).from(schema.user).where(eq(schema.user.id, LOCAL_USER.id));
  return user ?? LOCAL_USER;
}

export async function loadProfile(): Promise<ProfileView & { aiEnabled: boolean; profilePrompt: string | null }> {
  const db = await getBrowserDb();
  const [view, ai, profilePrompt] = await Promise.all([readProfile(db, await me(db)), aiEnabled(db), readProfilePrompt(db, LOCAL_USER.id)]);
  return { ...view, aiEnabled: ai, profilePrompt };
}

/** Jobs: the profile (for the search defaults) and the companies the user follows. */
export async function loadJobSearch(): Promise<ProfileView & { companies: FollowedCompanyView[]; evaluatedCount: number; savedCount: number }> {
  const db = await getBrowserDb();
  const [view, companies, evaluatedCount, savedCount] = await Promise.all([
    readProfile(db, await me(db)),
    readFollowedCompanies(db, LOCAL_USER.id),
    countEvaluatedJobs(db, LOCAL_USER.id),
    countSavedJobs(db, LOCAL_USER.id),
  ]);
  return { ...view, companies: companies.map(followedCompanyView), evaluatedCount, savedCount };
}

/** Saved jobs not applied to yet, from the browser database (so they open offline too). */
export async function loadSavedJobs(): Promise<{ jobs: JobListItem[]; aiEnabled: boolean }> {
  const db = await getBrowserDb();
  const { profile } = await readProfile(db, await me(db));
  const [jobs, ai] = await Promise.all([readSavedJobs(db, LOCAL_USER.id, profile), aiEnabled(db)]);
  return { jobs, aiEnabled: ai };
}

/** "Jobs you've evaluated", from the browser database. */
export async function loadEvaluatedJobs(filter: ParsedEvaluated): Promise<{ jobs: JobListItem[]; total: number; aiEnabled: boolean }> {
  const db = await getBrowserDb();
  const { profile } = await readProfile(db, await me(db));
  const [found, ai] = await Promise.all([readEvaluatedJobs(db, LOCAL_USER.id, profile, filter), aiEnabled(db)]);
  return { ...found, aiEnabled: ai };
}

export async function loadHome(): Promise<HomeData> {
  const db = await getBrowserDb();
  const [view, stats, ai, onboarding] = await Promise.all([
    readProfile(db, await me(db)),
    readDashboard(db, LOCAL_USER.id),
    aiEnabled(db),
    readOnboarding(db, LOCAL_USER.id),
  ]);
  return toHomeData(view, stats, ai, onboarding);
}

export async function loadPipeline(): Promise<BoardCard[]> {
  const db = await getBrowserDb();
  return toBoardCards(await readApplications(db, LOCAL_USER.id));
}

/** A search's stored results (from lite-search.ts), ranked for the list. */
export async function loadJobList(ids: string[], sort: JobSort): Promise<Omit<ResultsData, "statuses">> {
  const db = await getBrowserDb();
  const { profile } = await readProfile(db, await me(db));
  const [rows, saved, fits, ai] = await Promise.all([
    readJobsByIds(db, ids),
    readTrackedJobs(db, LOCAL_USER.id),
    readFitMatches(db, LOCAL_USER.id, ids),
    aiEnabled(db),
  ]);
  return {
    jobs: sortJobs(
      rows.map((row) => toListItem(row, profile, saved, fits)),
      sort,
    ),
    hasSkills: profile.skills.length > 0,
    aiEnabled: ai,
  };
}

export async function loadJob(
  id: string,
): Promise<{ job: JobListItem; aiEnabled: boolean; source: { name: string; url: string } | null } | null> {
  const db = await getBrowserDb();
  const { profile } = await readProfile(db, await me(db));
  const [job, ai] = await Promise.all([readJob(db, LOCAL_USER.id, id, profile), aiEnabled(db)]);
  return job && { job, aiEnabled: ai, source: sourceCredit(job.source) };
}

export async function loadSettings(): Promise<{
  ai: AiSettingsView;
  rapidApiKeyHint: string | null;
  companies: FollowedCompanyView[];
  countries: string[];
  jobspyEnabled: boolean;
  profilePrompt: string | null;
  cvPrompt: string | null;
  coverLetterPrompt: string | null;
  answerPrompt: string | null;
  interviewPrompt: string | null;
  emailPrompt: string | null;
  followUpRules: FollowUpRules;
  aiUsage: AiUsageView;
}> {
  const db = await getBrowserDb();
  const [row, companies, { profile }, usage] = await Promise.all([
    readSettings(db, LOCAL_USER.id),
    readFollowedCompanies(db, LOCAL_USER.id),
    readProfile(db, await me(db)),
    readAiUsage(db, LOCAL_USER.id).catch(() => NO_AI_USAGE),
  ]);
  const active = aiConfigFromRow(row, readKey);
  return {
    aiUsage: aiUsageView(usage, active, row?.aiDailyLimit ?? null),
    ai: aiSettingsView(row, readKey, active),
    rapidApiKeyHint: maskSecret(readKey(row?.rapidApiKeyEnc)),
    companies: companies.map(followedCompanyView),
    countries: [profile.country, ...profile.targetCountries],
    jobspyEnabled: Boolean(row?.jobspyEnabled),
    profilePrompt: row?.profilePrompt ?? null,
    cvPrompt: row?.cvPrompt ?? null,
    coverLetterPrompt: row?.coverLetterPrompt ?? null,
    answerPrompt: row?.answerPrompt ?? null,
    interviewPrompt: row?.interviewPrompt ?? null,
    emailPrompt: row?.emailPrompt ?? null,
    followUpRules: rulesOf(row?.followUpRules),
  };
}

/** When this browser started holding something worth backing up (a saved profile or job), or null if nothing yet. */
export async function loadDataSince(): Promise<Date | null> {
  const db = await getBrowserDb();
  const [[profile], [apps]] = await Promise.all([
    db.select({ at: schema.profile.onboardedAt }).from(schema.profile).where(eq(schema.profile.userId, LOCAL_USER.id)),
    db.select({ at: min(schema.application.createdAt) }).from(schema.application).where(eq(schema.application.userId, LOCAL_USER.id)),
  ]);
  const dates = [profile?.at, apps?.at].filter((d): d is Date => d instanceof Date);
  return dates.length ? new Date(Math.min(...dates.map((d) => d.getTime()))) : null;
}

export async function loadWelcome(): Promise<OnboardingData> {
  const db = await getBrowserDb();
  const [{ profile, cvFileName }, ai, onboarding] = await Promise.all([readProfile(db, await me(db)), aiEnabled(db), readOnboarding(db, LOCAL_USER.id)]);
  return toOnboardingData(profile, cvFileName, ai, onboarding, true);
}

export async function loadApplied(): Promise<AppliedItem[]> {
  const db = await getBrowserDb();
  return toAppliedItems(await readApplications(db, LOCAL_USER.id));
}

export async function loadApplication(id: string): Promise<ApplicationData | null> {
  const db = await getBrowserDb();
  const application = await readApplication(db, LOCAL_USER.id, id);
  if (!application) return null;
  const [{ profile }, ai] = await Promise.all([readProfile(db, await me(db)), aiEnabled(db)]);
  const job = application.jobId ? await readJob(db, LOCAL_USER.id, application.jobId, profile) : null;
  const user = await me(db);
  const [cv, letter, questions, outreach] = await Promise.all([
    readCvPage(db, user, id, ai),
    readLetterPage(db, user, id, ai),
    readQuestionsPage(db, user, id, ai),
    readOutreachSummary(db, user.id, id),
  ]);
  return toApplicationData(application, job, ai, job && sourceCredit(job.source), { cv, letter, questions, outreach });
}

export async function loadCvPage(applicationId: string): Promise<CvPageData | null> {
  const db = await getBrowserDb();
  return readCvPage(db, await me(db), applicationId, await aiEnabled(db));
}

export async function loadLetterPage(applicationId: string): Promise<LetterPageData | null> {
  const db = await getBrowserDb();
  return readLetterPage(db, await me(db), applicationId, await aiEnabled(db));
}

export async function loadCoach(): Promise<{ items: InterviewListItem[]; progress: InterviewProgress }> {
  const db = await getBrowserDb();
  const [items, progress] = await Promise.all([readInterviewList(db, LOCAL_USER.id), readInterviewProgress(db, LOCAL_USER.id)]);
  return { items, progress };
}

export async function loadInterview(id: string): Promise<InterviewPageData | null> {
  const db = await getBrowserDb();
  const [interview, ai] = await Promise.all([readInterview(db, LOCAL_USER.id, id), aiEnabled(db)]);
  return interview && { interview, aiEnabled: ai };
}

export async function loadInterviewSetup(applicationId: string | null): Promise<InterviewSetupData> {
  const db = await getBrowserDb();
  return readInterviewSetup(db, await me(db), applicationId, await aiEnabled(db));
}

export async function loadOutreachPage(applicationId: string): Promise<OutreachPageData | null> {
  const db = await getBrowserDb();
  return readOutreachPage(db, await me(db), applicationId, await aiEnabled(db));
}

export async function loadQuestionsPage(applicationId: string): Promise<QuestionsData | null> {
  const db = await getBrowserDb();
  return readQuestionsPage(db, await me(db), applicationId, await aiEnabled(db));
}
