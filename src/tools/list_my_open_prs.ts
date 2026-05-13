/**
 * github_list_my_open_prs
 *
 * Lists pull requests opened by the authenticated user across configured repos
 * (or globally if no repo filter). Different from list_review_prs which shows
 * PRs OTHERS opened that need YOUR review. This is YOUR own work in flight.
 *
 * Output groups by status: Draft, Awaiting review, In review, Approved (ready
 * to merge), Stale (no activity in N days).
 */

import type { GitHubClient } from "../github-client.js";

export interface ListMyOpenPrsOptions {
  repos: string[];
  staleAfterDays: number;
}

export async function listMyOpenPrs(
  gh: GitHubClient,
  opts: ListMyOpenPrsOptions
): Promise<string> {
  const user = await gh.getAuthenticatedUser();

  const repoFilter = opts.repos.length > 0 ? opts.repos.map((r) => `repo:${r}`).join(" ") : "";
  const query = [`is:pr`, `is:open`, `author:${user}`, repoFilter].filter(Boolean).join(" ");

  const { data } = await gh.octokit.rest.search.issuesAndPullRequests({
    q: query,
    sort: "updated",
    order: "desc",
    per_page: 100,
  });

  if (data.total_count === 0) {
    const repoNote = opts.repos.length > 0 ? ` in: ${opts.repos.join(", ")}` : "";
    return [
      `You don't have any open PRs${repoNote}.`,
      "",
      "Suggestions:",
      "- Want to see PRs others need you to review? Use `github_list_review_prs`.",
      "- Want to see what shipped recently? Use `github_weekly_digest`.",
    ].join("\n");
  }

  const now = Date.now();
  const staleMs = opts.staleAfterDays * 24 * 60 * 60 * 1000;

  const draft: typeof data.items = [];
  const awaiting: typeof data.items = [];
  const reviewing: typeof data.items = [];
  const stale: typeof data.items = [];

  for (const pr of data.items) {
    const ageMs = now - new Date(pr.updated_at).getTime();
    if (ageMs > staleMs) {
      stale.push(pr);
      continue;
    }
    if (pr.draft) {
      draft.push(pr);
      continue;
    }
    // Heuristic: if there are comments, treat as in review; else awaiting.
    if ((pr.comments ?? 0) > 0) {
      reviewing.push(pr);
    } else {
      awaiting.push(pr);
    }
  }

  const lines: string[] = [];
  lines.push(`# Your open PRs (${data.total_count})`);

  function section(title: string, list: typeof data.items, hint: string) {
    if (list.length === 0) return;
    lines.push(`\n## ${title} (${list.length})`);
    if (hint) lines.push(`_${hint}_\n`);
    for (const pr of list) {
      const repoUrl = pr.repository_url ?? "";
      const repoName = repoUrl.replace("https://api.github.com/repos/", "");
      const ageDays = Math.floor(
        (Date.now() - new Date(pr.created_at).getTime()) / (1000 * 60 * 60 * 24)
      );
      lines.push(
        `- [#${pr.number}](${pr.html_url}) **${pr.title}** — ${repoName}, ${ageDays}d old, ${pr.comments ?? 0} comments`
      );
    }
  }

  section("Awaiting review", awaiting, "No comments yet. Consider pinging a reviewer if it's been a while.");
  section("In review", reviewing, "Active discussion. Check for unresolved threads.");
  section("Draft", draft, "Still in progress. Mark ready for review when done.");
  section(
    "Stale",
    stale,
    `No activity for ${opts.staleAfterDays}+ days. Time to push, close, or convert to draft.`
  );

  return lines.join("\n");
}
