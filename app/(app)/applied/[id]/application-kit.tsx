"use client";

import { BellRing, Check, ChevronRight, Copy, Download, FileText, Loader2, Mail, MessageSquareText, Send, Sparkles, TriangleAlert, Wand2 } from "lucide-react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { AgentPrompt } from "@/components/app/agent-prompt";
import { prepareApplicationPrompt } from "@/lib/mcp/agent-prompts";
import { useState, type ReactNode } from "react";
import { Button, buttonVariants } from "@/components/ui/button";
import { Card, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { draftLetter, tailorCv } from "@/lib/client/mutations";
import { cvFileName, renderCvPdf } from "@/lib/cv/pdf";
import type { CvContent, CvTailoring } from "@/lib/cv/types";
import { JOBS_SEARCH_PARAM, withJobsSearch } from "@/lib/jobs/application-navigation";
import { letterFileName, renderLetterPdf } from "@/lib/letter/pdf";
import { letterText, wordCount, type LetterContent, type LetterReview } from "@/lib/letter/types";
import type { OutreachSummary } from "@/lib/outreach/outreach";
import type { QuestionItem, QuestionsData } from "@/lib/questions/types";
import { cn } from "@/lib/utils";
import type { ApplicationKit as Kit } from "../view-data";

const when = (iso: string) => new Date(iso).toLocaleString("en", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });

function save(blob: Blob, name: string) {
  const url = URL.createObjectURL(blob);
  Object.assign(document.createElement("a"), { href: url, download: name }).click();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

type Busy = "cv-ai" | "cv-pdf" | "letter-ai" | "letter-pdf" | null;

/**
 * Everything to send with this application, ready in place: generate the tailored CV and the
 * cover letter with one click each (or both at once), download the CV, copy the letter. Each
 * row links to its own page for the full editor, the checks and the prompt.
 */
export function ApplicationKit({ applicationId, role, company, kit }: { applicationId: string; role: string; company: string; kit: Kit }) {
  const jobsSearch = useSearchParams().get(JOBS_SEARCH_PARAM);
  const applicationPath = `/applied/${applicationId}`;
  const [cv, setCv] = useState<{ content: CvContent; tailoring: CvTailoring | null } | null>(kit.cv && { content: kit.cv.content, tailoring: kit.cv.tailoring });
  const [letter, setLetter] = useState<{ content: LetterContent; review: LetterReview | null } | null>(
    kit.letter && { content: kit.letter.content, review: kit.letter.review },
  );
  const [busy, setBusy] = useState<Busy>(null);
  const [all, setAll] = useState(false);
  const [errors, setErrors] = useState<{ cv?: string; letter?: string; setup?: boolean }>({});
  const [copied, setCopied] = useState(false);

  const info = kit.cv ?? kit.letter;
  const canAi = Boolean(info?.aiEnabled && info.hasPosting);
  const profileEmpty = Boolean(info?.profileEmpty);
  const hasLetter = Boolean(letter?.content.body.trim());

  async function runCv(): Promise<boolean> {
    setBusy("cv-ai");
    setErrors((e) => ({ ...e, cv: undefined }));
    const result = await tailorCv(applicationId);
    setBusy(null);
    if (!result.ok) {
      setErrors((e) => ({ ...e, cv: result.error, setup: result.needsSetup }));
      return false;
    }
    setCv(result.data);
    return true;
  }

  /** `replace`: part of "Prepare all", which already said it writes everything fresh. */
  async function runLetter(replace = false): Promise<boolean> {
    if (hasLetter && !replace && !window.confirm("Write a new draft? It replaces the current letter.")) return false;
    setBusy("letter-ai");
    setErrors((e) => ({ ...e, letter: undefined }));
    const result = await draftLetter(applicationId);
    setBusy(null);
    if (!result.ok) {
      setErrors((e) => ({ ...e, letter: result.error, setup: result.needsSetup }));
      return false;
    }
    setLetter(result.data);
    setCopied(false);
    return true;
  }

  // One after the other: a local model handles one request at a time anyway.
  async function runAll() {
    if ((cv?.tailoring || hasLetter) && !window.confirm("This tailors your CV and writes the cover letter again, replacing what's there. Continue?")) return;
    setAll(true);
    if (await runCv()) await runLetter(true);
    setAll(false);
  }

  async function downloadCv() {
    if (!cv) return;
    setBusy("cv-pdf");
    try {
      save(await renderCvPdf(cv.content), cvFileName(cv.content, company));
    } catch {
      setErrors((e) => ({ ...e, cv: "Couldn't make the PDF. Please try again." }));
    } finally {
      setBusy(null);
    }
  }

  async function downloadLetter() {
    if (!letter) return;
    setBusy("letter-pdf");
    try {
      save(await renderLetterPdf(letter.content), letterFileName(letter.content, company));
    } catch {
      setErrors((e) => ({ ...e, letter: "Couldn't make the PDF. Please try again." }));
    } finally {
      setBusy(null);
    }
  }

  async function copyLetter() {
    if (!letter) return;
    try {
      await navigator.clipboard.writeText(letterText(letter.content));
      setCopied(true);
    } catch {
      setErrors((e) => ({ ...e, letter: "Couldn't copy. Open the letter and copy it from there." }));
    }
  }

  const working = busy !== null;
  const cvWarnings = cv?.tailoring?.warnings.length ?? 0;
  const letterWarnings = letter?.review?.warnings.length ?? 0;

  return (
    <Card>
      <CardHeader>
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div>
            <CardTitle>Your application kit</CardTitle>
            <CardDescription>Get what you&apos;ll send ready here, then continue to the posting.</CardDescription>
          </div>
          {canAi && !profileEmpty && (
            <Button size="sm" onClick={() => void runAll()} disabled={working}>
              {all ? <Loader2 className="animate-spin" /> : <Wand2 />} {all ? "Preparing…" : "Prepare all with AI"}
            </Button>
          )}
        </div>
      </CardHeader>

      {profileEmpty ? (
        <p className="px-5 py-4 text-[13px] text-muted">
          Your CV and cover letter are written from your profile.{" "}
          <Link href="/profile" className="font-medium text-brand-ink hover:underline">
            Fill in your profile or import your CV
          </Link>{" "}
          first.
        </p>
      ) : (
        <ul className="flex flex-col divide-y divide-border">
          <KitRow
            icon={FileText}
            title="Tailored CV"
            href={withJobsSearch(`${applicationPath}/cv`, jobsSearch)}
            status={
              cv?.tailoring
                ? `Tailored ${when(cv.tailoring.at)}`
                : kit.cv?.saved
                  ? "Edited from your profile"
                  : "From your profile, not tailored to this job yet"
            }
            done={Boolean(cv?.tailoring)}
            warnings={cvWarnings}
            error={errors.cv}
            busyText={busy === "cv-ai" ? "Tailoring your CV… local models can take a minute or two." : null}
          >
            {canAi && (
              <Button size="sm" variant={cv?.tailoring ? "secondary" : "primary"} onClick={() => void runCv()} disabled={working}>
                {busy === "cv-ai" ? <Loader2 className="animate-spin" /> : <Sparkles />} {cv?.tailoring ? "Tailor again" : "Tailor with AI"}
              </Button>
            )}
            <Button size="sm" variant={cv?.tailoring ? "primary" : "secondary"} onClick={() => void downloadCv()} disabled={working || !cv}>
              {busy === "cv-pdf" ? <Loader2 className="animate-spin" /> : <Download />} Download PDF
            </Button>
          </KitRow>

          <KitRow
            icon={Mail}
            title="Cover letter"
            href={withJobsSearch(`${applicationPath}/cover-letter`, jobsSearch)}
            status={
              letter?.review
                ? `Drafted ${when(letter.review.at)}, ${wordCount(letter.content.body)} words`
                : hasLetter
                  ? `Written by you, ${wordCount(letter!.content.body)} words`
                  : "Not written yet"
            }
            done={hasLetter}
            warnings={letterWarnings}
            error={errors.letter}
            busyText={busy === "letter-ai" ? "Writing your cover letter… local models can take a minute or two." : null}
            preview={hasLetter ? letterText(letter!.content) : undefined}
          >
            {canAi && (
              <Button size="sm" variant={hasLetter ? "secondary" : "primary"} onClick={() => void runLetter()} disabled={working}>
                {busy === "letter-ai" ? <Loader2 className="animate-spin" /> : <Sparkles />} {hasLetter ? "Write again" : "Write with AI"}
              </Button>
            )}
            {hasLetter && (
              <>
                <Button size="sm" onClick={() => void copyLetter()} disabled={working}>
                  {copied ? <Check /> : <Copy />} {copied ? "Copied" : "Copy text"}
                </Button>
                <Button size="sm" variant="secondary" onClick={() => void downloadLetter()} disabled={working}>
                  {busy === "letter-pdf" ? <Loader2 className="animate-spin" /> : <Download />} PDF
                </Button>
              </>
            )}
          </KitRow>

          {kit.questions && <QuestionsRow href={withJobsSearch(`${applicationPath}/questions`, jobsSearch)} data={kit.questions} />}
          {kit.outreach && <OutreachRow path={`${applicationPath}/emails`} jobsSearch={jobsSearch} data={kit.outreach} />}
        </ul>
      )}

      {!profileEmpty && info && !canAi && (
        <p className="border-t border-border px-5 py-3 text-xs text-muted">
          {!info.hasPosting ? (
            "The posting isn't stored anymore, so AI can't tailor to it. You can still edit and download what's here."
          ) : (
            <>
              <Link href="/settings" className="font-medium text-brand-ink hover:underline">
                Choose an AI provider
              </Link>{" "}
              to tailor your CV and write the letter in one click. Without it, you can still edit and download them.
            </>
          )}
        </p>
      )}
      {!profileEmpty && info?.hasPosting && !canAi && (
        <AgentPrompt
          className="mx-5 mb-4"
          prompt={prepareApplicationPrompt({ id: applicationId, role, company })}
          what="tailors your CV, writes the cover letter and drafts the application email with your plan. They show up here"
        />
      )}
      {errors.setup && (
        <p className="border-t border-border px-5 py-3 text-xs text-danger">
          AI isn&apos;t set up.{" "}
          <Link href="/settings" className="font-medium underline">
            Open Settings
          </Link>
        </p>
      )}
    </Card>
  );
}

function RowIcon({ icon: Icon, done = false }: { icon: typeof FileText; done?: boolean }) {
  return (
    <span
      className={cn(
        "grid size-8 shrink-0 place-items-center rounded-md border",
        done ? "border-success/30 bg-success-soft text-success" : "border-border bg-surface-2 text-muted",
      )}
    >
      {done ? <Check className="size-4" /> : <Icon className="size-4" strokeWidth={1.75} />}
    </span>
  );
}

function KitRow({
  icon,
  title,
  href,
  status,
  done,
  warnings,
  error,
  busyText,
  preview,
  children,
}: {
  icon: typeof FileText;
  title: string;
  href: string;
  status: string;
  done: boolean;
  warnings: number;
  error?: string;
  busyText: string | null;
  preview?: string;
  children: ReactNode;
}) {
  return (
    <li className="flex gap-3 px-5 py-3.5">
      <RowIcon icon={icon} done={done} />
      <div className="flex min-w-0 flex-1 flex-col gap-2">
        <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5">
          <p className="text-[13px] font-medium">{title}</p>
          <Link href={href} className="inline-flex items-center gap-0.5 text-xs font-medium text-muted hover:text-fg">
            Review &amp; edit <ChevronRight className="size-3.5" />
          </Link>
        </div>
        <p className="-mt-1.5 text-xs text-muted">{status}</p>
        {preview && (
          <div className="rounded-md border border-border bg-surface-2 px-3 py-2">
            <ExpandableText text={preview} />
          </div>
        )}
        {warnings > 0 && (
          <Link href={href} className="flex items-center gap-1.5 text-xs font-medium text-warning hover:underline">
            <TriangleAlert className="size-3.5" /> {warnings} thing{warnings === 1 ? "" : "s"} to check before you send
          </Link>
        )}
        {busyText && <p className="text-xs text-muted">{busyText}</p>}
        {error && <p className="text-xs text-danger">{error}</p>}
        <div className="flex flex-wrap gap-1.5">{children}</div>
      </div>
    </li>
  );
}

/** The final answers to the form's questions, ready to copy. Adding, rewriting and the prompt live on the questions page. */
function QuestionsRow({ href, data }: { href: string; data: QuestionsData }) {
  const [copied, setCopied] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const answered = data.items.filter((i) => i.answer.trim());
  const warnings = data.items.reduce((n, i) => n + (i.draft?.warnings.length ? 1 : 0), 0);

  async function copy(item: QuestionItem) {
    try {
      await navigator.clipboard.writeText(item.answer);
      setCopied(item.id);
    } catch {
      setError("Couldn't copy. Open the questions page and copy it from there.");
    }
  }

  return (
    <li className="flex gap-3 px-5 py-3.5">
      <RowIcon icon={MessageSquareText} done={data.items.length > 0 && answered.length === data.items.length} />
      <div className="flex min-w-0 flex-1 flex-col gap-2">
        <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5">
          <p className="text-[13px] font-medium">Application questions</p>
          <Link href={href} className="inline-flex items-center gap-0.5 text-xs font-medium text-muted hover:text-fg">
            Review &amp; edit <ChevronRight className="size-3.5" />
          </Link>
        </div>
        <p className="-mt-1.5 text-xs text-muted">
          {data.items.length
            ? `${answered.length} of ${data.items.length} answered`
            : "Paste the questions from the application form and get answers grounded in your experience."}
        </p>
        {data.items.map((item) => (
          <div key={item.id} className="flex flex-col gap-1.5 rounded-md border border-border bg-surface-2 px-3 py-2">
            <p className="text-xs font-medium whitespace-pre-line">{item.question}</p>
            {item.answer.trim() ? (
              <>
                <ExpandableText text={item.answer} />
                <Button size="sm" variant="secondary" className="self-start" onClick={() => void copy(item)}>
                  {copied === item.id ? <Check /> : <Copy />} {copied === item.id ? "Copied" : "Copy answer"}
                </Button>
              </>
            ) : (
              <Link href={href} className="text-xs font-medium text-brand-ink hover:underline">
                Not answered yet. Answer it
              </Link>
            )}
          </div>
        ))}
        {warnings > 0 && (
          <Link href={href} className="flex items-center gap-1.5 text-xs font-medium text-warning hover:underline">
            <TriangleAlert className="size-3.5" /> {warnings} answer{warnings === 1 ? "" : "s"} to check before you send
          </Link>
        )}
        {error && <p className="text-xs text-danger">{error}</p>}
        {data.items.length === 0 && (
          <div className="flex flex-wrap gap-1.5">
            <Link href={href} className={buttonVariants({ size: "sm" })}>
              Add questions
            </Link>
          </div>
        )}
      </div>
    </li>
  );
}

/** The application email, its variants and the follow-ups: what was sent and what's next. */
function OutreachRow({ path, jobsSearch, data }: { path: string; jobsSearch: string | null; data: OutreachSummary }) {
  const href = withJobsSearch(path, jobsSearch);
  const draftHref = data.next ? withJobsSearch(`${path}?draft=${data.next.kind}`, jobsSearch) : href;
  return (
    <li className="flex gap-3 px-5 py-3.5">
      <RowIcon icon={Send} done={data.sent > 0} />
      <div className="flex min-w-0 flex-1 flex-col gap-2">
        <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5">
          <p className="text-[13px] font-medium">Emails and follow-ups</p>
          <Link href={href} className="inline-flex items-center gap-0.5 text-xs font-medium text-muted hover:text-fg">
            Open <ChevronRight className="size-3.5" />
          </Link>
        </div>
        <p className="-mt-1.5 text-xs text-muted">
          {data.lastSent
            ? `${data.sent} sent · last: ${data.lastSent.label}, ${data.lastSent.on}`
            : "Apply by email, ask for a referral or write to the hiring manager. RolePort drafts it; you send it."}
        </p>
        {data.paused ? (
          <p className="text-xs text-muted">Follow-ups paused: they replied.</p>
        ) : (
          data.next && (
            <Link
              href={draftHref}
              className={cn("flex items-center gap-1.5 text-xs font-medium hover:underline", data.next.due ? "text-warning" : "text-muted")}
            >
              <BellRing className="size-3.5" /> {data.next.label}: {data.next.when.toLowerCase()}
            </Link>
          )
        )}
        <div className="flex flex-wrap gap-1.5">
          <Link href={data.next?.due ? draftHref : href} className={buttonVariants({ size: "sm", variant: data.next?.due || !data.sent ? "primary" : "secondary" })}>
            {data.next?.due ? "Write the follow-up" : data.sent ? "Open emails" : "Write an email"}
          </Link>
        </div>
      </div>
    </li>
  );
}

/** Long text cut to a few lines, with a toggle to read all of it in place. Short text shows as is. */
function ExpandableText({ text }: { text: string }) {
  const [open, setOpen] = useState(false);
  const long = text.length > 280 || text.split("\n").length > 4;
  return (
    <div className="flex flex-col items-start gap-1.5">
      <p className={cn("text-xs leading-relaxed whitespace-pre-line text-muted", long && !open && "line-clamp-4")}>{text}</p>
      {long && (
        <button type="button" onClick={() => setOpen((o) => !o)} aria-expanded={open} className="text-xs font-medium text-brand-ink hover:underline">
          {open ? "Show less" : "Show more"}
        </button>
      )}
    </div>
  );
}
