export const JOBS_SEARCH_PARAM = "jobsSearch";

/** An empty search still records that the application was opened from Jobs. */
export function jobsSearchFromLocation(pathname: string, search: Pick<URLSearchParams, "get" | "toString">): string | null {
  if (pathname === "/jobs") return search.toString();
  return pathname.startsWith("/jobs/") ? (search.get(JOBS_SEARCH_PARAM) ?? "") : null;
}

export function withJobsSearch(href: string, jobsSearch: string | null): string {
  if (jobsSearch === null) return href;
  const [path, search] = href.split("?");
  const params = new URLSearchParams(search);
  params.set(JOBS_SEARCH_PARAM, jobsSearch);
  return `${path}?${params}`;
}
