"use client";

import { ArrowLeft } from "lucide-react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { JOBS_SEARCH_PARAM } from "@/lib/jobs/application-navigation";

export function BackToJobs({ alwaysShow = false }: { alwaysShow?: boolean }) {
  const jobsSearch = useSearchParams().get(JOBS_SEARCH_PARAM) ?? (alwaysShow ? "" : null);
  if (jobsSearch === null) return null;

  return (
    <Link href={{ pathname: "/jobs", search: jobsSearch }} className="inline-flex items-center gap-1.5 text-sm font-semibold text-muted hover:text-fg">
      <ArrowLeft className="size-4" /> Back to jobs
    </Link>
  );
}
