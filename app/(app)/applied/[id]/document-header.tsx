"use client";

import { ArrowLeft } from "lucide-react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { JOBS_SEARCH_PARAM, withJobsSearch } from "@/lib/jobs/application-navigation";

/** Back link and title for the documents prepared for an application (tailored CV, cover letter). */
export function DocumentHeader({ applicationId, title, role, company }: { applicationId: string; title: string; role: string; company: string }) {
  const jobsSearch = useSearchParams().get(JOBS_SEARCH_PARAM);
  return (
    <>
      <Link href={withJobsSearch(`/applied/${applicationId}`, jobsSearch)} className="mb-6 inline-flex items-center gap-1.5 text-sm font-semibold text-muted hover:text-fg">
        <ArrowLeft className="size-4" /> Back to the application
      </Link>
      <div className="mb-6">
        <h1 className="text-xl font-semibold tracking-tight">{title}</h1>
        <p className="mt-1 text-[13px] text-muted">
          For {role} at {company}
        </p>
      </div>
    </>
  );
}
