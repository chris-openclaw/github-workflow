/**
 * github_triage_issues
 *
 * Returns a categorized view of issues in a repo that need attention:
 *   - Stale: no activity in N days
 *   - Un-triaged: no labels
 *   - High comment heat: 5+ comments
 *   - Assigned to me (optional)
 *
 * Output is Markdown, sorted by issue number within each section. The agent
 * can summarize or prioritize from there.
 */

import type { GitHubClient } from "../github-client.js";

export interface TriageIssuesOptions {
  repo: string;
  staleAfterDays: number;
  includeAssignedToMe: boolean;
}

export async function triageIssues(
  gh: GitHubClient,
  opts: TriageIssuesOptions
): Promise<string> {
  const { owner, repo } = gh.parseRepo(opts.repo);

  // Fetch up to 200 open issues (most repos won't have more; bigger repos need pagination v0.2).
  const { data } = await gh.octokit.rest.issues.listForRepo({
    owner,
    repo,
    state: "open",
    per_page: 100,
  });

  // Filter out pull requests (the issues endpoint returns both).
  const issues = data.filter((i) => !i.pull_request);

  if (issues.length === 0) {
    return `No open issues in ${opts.repo}.`;
  }

  const now = Date.now();
  const staleThresholdMs = opts.staleAfterDays * 24 * 60 * 60 * 1000;

  const stale: typeof issues = [];
  const untriaged: typeof issues = [];
  const heat: typeof issues = [];
  const mine: typeof issues = [];

  let user: string | undefined;
  if (opts.includeAssignedToMe) {
    try {
      user = await gh.getAuthenticatedUser();
    } catch {
      // If we can't resolve the user, skip the "mine" section.
    }
  }

  for (const issue of issues) {
    const lastActivity = new Date(issue.updated_at).getTime();
    if (now - lastActivity > staleThresholdMs) {
      stale.push(issue);
    }
    if (!issue.labels || issue.labels.length === 0) {
      untriaged.push(issue);
    }
    if ((issue.comments ?? 0) >= 5) {
      heat.push(issue);
    }
    if (user && issue.assignees?.some((a) => a.login === user)) {
      mine.push(issue);
    }
  }

  const lines: string[] = [];
  lines.push(`# Issue triage for ${opts.repo}`);
  lines.push(`${issues.length} open issues.\n`);

  function section(title: string, list: typeof issues, hint: string) {
    if (list.length === 0) return;
    lines.push(`## ${title} (${list.length})`);
    lines.push(`_${hint}_\n`);
    for (const i of list.slice(0, 15)) {
      const ageDays = Math.floor((now - new Date(i.updated_at).getTime()) / (1000 * 60 * 60 * 24));
      const labelStr = (i.labels ?? [])
        .map((l) => (typeof l === "string" ? l : l.name))
        .filter(Boolean)
        .join(", ");
      lines.push(
        `- [#${i.number}](${i.html_url}) **${i.title}** — ${i.comments ?? 0} comments, ${ageDays}d since update${labelStr ? `, [${labelStr}]` : ""}`
      );
    }
    if (list.length > 15) {
      lines.push(`_(+${list.length - 15} more not shown)_`);
    }
    lines.push("");
  }

  section(
    "Stale",
    stale,
    `No activity for ${opts.staleAfterDays}+ days. Consider closing, pinging, or labeling 'needs-info'.`
  );
  section("Un-triaged", untriaged, "No labels yet. Apply at minimum type + priority.");
  section("High comment heat", heat, "5+ comments. Likely needs a decision or a resolution comment.");
  if (opts.includeAssignedToMe && user) {
    section("Assigned to you", mine, "Your current open assignments.");
  }

  return lines.join("\n");
}
