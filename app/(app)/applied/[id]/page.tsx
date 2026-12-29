import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { JobsBackLink } from "@/components/jobs/jobs-back-link";
import { isAiConfigured } from "@/lib/ai/config";
import { getMyApplicationKit } from "@/lib/documents/data";
import { getMyApplication } from "@/lib/jobs/data";
import { sourceCredit } from "@/lib/jobs/sources/credits";
import { isLite } from "@/lib/mode";
import { toApplicationData } from "../view-data";
import { ApplicationView } from "./application-view";
import { LiteApplication } from "./lite-application";

export const metadata: Metadata = { title: "Application" };

// Where "Apply" leads: the saved posting, its progress, and the CV and cover letter to send with it.
export default function ApplicationPage(props: PageProps<"/applied/[id]">) {
  return (
    <>
      <nav aria-label="Application navigation" className="mb-6">
        <Suspense>
          <JobsBackLink defaultDestination="/applied" />
        </Suspense>
      </nav>
      <Suspense fallback={<div className="h-96 animate-pulse rounded-xl bg-surface-3" />}>
        {/* Lite reads the id in the browser (useParams), so the page shell still prerenders. */}
        {isLite ? <LiteApplication /> : <Application params={props.params} />}
      </Suspense>
    </>
  );
}

async function Application({ params }: { params: PageProps<"/applied/[id]">["params"] }) {
  const { id } = await params;
  const [found, aiEnabled] = await Promise.all([getMyApplication(id), isAiConfigured()]);
  if (!found) notFound();
  const { application, job } = found;
  const kit = await getMyApplicationKit(id, aiEnabled);
  return <ApplicationView data={toApplicationData(application, job, aiEnabled, job && sourceCredit(job.source), kit)} />;
}
