"use client";

import { ArrowLeft } from "lucide-react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { JOBS_SEARCH_PARAM } from "@/lib/jobs/application-navigation";

export function JobsBackLink({ defaultDestination = "/jobs" }: { defaultDestination?: "/jobs" | "/applied" }) {
  const jobsSearch = useSearchParams().get(JOBS_SEARCH_PARAM);
  const destination = jobsSearch === null ? defaultDestination : "/jobs";

  return (
    <Link href={{ pathname: destination, search: jobsSearch ?? "" }} className="inline-flex items-center gap-1.5 text-sm font-semibold text-muted hover:text-fg">
      <ArrowLeft className="size-4" /> {destination === "/jobs" ? "Back to Jobs" : "Back to Applied Jobs"}
    </Link>
  );
}
