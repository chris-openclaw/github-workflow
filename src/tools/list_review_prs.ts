/**
 * github_list_review_prs
 *
 * Surfaces PRs across configured repos where the authenticated user has been
 * requested as a reviewer. Uses GitHub's search API with `review-requested:@me`
 * for efficiency.
 *
 * Returns a Markdown-formatted list grouped by repo, sorted by age (oldest first),
 * with a one-line risk hint per PR.
 */

import type { GitHubClient } from "../github-client.js";

export interface ListReviewPrsOptions {
  repos: string[];
  maxAgeDays: number;
}

export async function listReviewPrs(
  gh: GitHubClient,
  opts: ListReviewPrsOptions
): Promise<string> {
  const user = await gh.getAuthenticatedUser();

  // Build a single search query across all repos. If none specified, search globally
  // (across all repos the user has access to).
  const repoFilter = opts.repos.length > 0 ? opts.repos.map((r) => `repo:${r}`).join(" ") : "";
  const ageDate = new Date(Date.now() - opts.maxAgeDays * 24 * 60 * 60 * 1000)
    .toISOString()
    .slice(0, 10);

  const query = [
    `is:pr`,
    `is:open`,
    `review-requested:${user}`,
    `created:>=${ageDate}`,
    repoFilter,
  ]
    .filter(Boolean)
    .join(" ");

  const { data } = await gh.octokit.rest.search.issuesAndPullRequests({
    q: query,
    sort: "created",
    order: "asc",
    per_page: 50,
  });

  if (data.total_count === 0) {
    const repoNote = opts.repos.length > 0 ? ` in: ${opts.repos.join(", ")}` : "";
    return [
      `No PRs awaiting your review${repoNote}.`,
      "",
      "Suggestions:",
      "- Want to see your own open PRs? Use `github_list_my_open_prs`.",
      "- Want a status overview? Use `github_weekly_digest`.",
      "- Want to find old issues that need attention? Use `github_triage_issues`.",
    ].join("\n");
  }

  // Group by repo for readability.
  const byRepo = new Map<string, typeof data.items>();
  for (const item of data.items) {
    const repoUrl = item.repository_url ?? "";
    const repoName = repoUrl.replace("https://api.github.com/repos/", "");
    if (!byRepo.has(repoName)) byRepo.set(repoName, []);
    byRepo.get(repoName)!.push(item);
  }

  const lines: string[] = [`# PRs awaiting your review (${data.total_count})\n`];
  for (const [repoName, items] of byRepo.entries()) {
    lines.push(`\n## ${repoName}`);
    for (const item of items) {
      const ageDays = Math.floor(
        (Date.now() - new Date(item.created_at).getTime()) / (1000 * 60 * 60 * 24)
      );
      const riskHint = inferRiskHint(item.title);
      lines.push(
        `- [#${item.number}](${item.html_url}) **${item.title}** — by @${item.user?.login ?? "?"}, ${ageDays}d old${riskHint ? `. ${riskHint}` : ""}`
      );
    }
  }

  return lines.join("\n");
}

/**
 * Very lightweight risk hint based on PR title keywords. Real risk scoring would
 * look at file paths, diff size, and labels (planned for v0.2).
 */
function inferRiskHint(title: string): string | undefined {
  const lower = title.toLowerCase();
  if (/\b(migration|migrate|schema)\b/.test(lower)) return "Touches schema/migration — review carefully.";
  if (/\b(auth|login|session|token)\b/.test(lower)) return "Auth-related — review security implications.";
  if (/\b(breaking|major)\b/.test(lower)) return "Marked as breaking change.";
  if (/\b(hotfix|urgent|critical)\b/.test(lower)) return "Urgent / hotfix — context may be missing.";
  if (/\b(refactor|rewrite|rework)\b/.test(lower)) return "Refactor — verify behavior preservation.";
  return undefined;
}
