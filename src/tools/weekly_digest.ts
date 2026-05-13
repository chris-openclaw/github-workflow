/**
 * github_weekly_digest
 *
 * Cross-repo "state of my work" view. For each configured repo:
 *   - Merged PRs in the lookback window (what shipped)
 *   - Currently open PRs sorted by age (what's stuck)
 *   - Stale or un-labeled issues (what needs attention)
 *
 * Aimed at being the single command a developer runs Monday morning to know
 * what happened last week and what they should be looking at.
 */

import type { GitHubClient } from "../github-client.js";

export interface WeeklyDigestOptions {
  repos: string[];
  days: number;
}

export async function weeklyDigest(
  gh: GitHubClient,
  opts: WeeklyDigestOptions
): Promise<string> {
  const since = new Date(Date.now() - opts.days * 24 * 60 * 60 * 1000);
  const sinceIso = since.toISOString();

  const lines: string[] = [];
  lines.push(`# Weekly digest (last ${opts.days} days)`);
  lines.push(`_Generated ${new Date().toISOString().slice(0, 10)} across ${opts.repos.length} repo(s)_\n`);

  let totalMerged = 0;
  let totalOpen = 0;
  let totalIssues = 0;

  for (const spec of opts.repos) {
    const { owner, repo } = gh.parseRepo(spec);
    lines.push(`---\n## ${spec}\n`);

    // Merged PRs in window.
    const mergedQuery = `repo:${spec} is:pr is:merged merged:>=${sinceIso.slice(0, 10)}`;
    const mergedRes = await gh.octokit.rest.search.issuesAndPullRequests({
      q: mergedQuery,
      sort: "updated",
      order: "desc",
      per_page: 30,
    });

    lines.push(`### Shipped (${mergedRes.data.total_count})`);
    if (mergedRes.data.total_count === 0) {
      lines.push("_Nothing merged in this window._");
    } else {
      for (const item of mergedRes.data.items.slice(0, 10)) {
        lines.push(`- [#${item.number}](${item.html_url}) ${item.title} — @${item.user?.login ?? "?"}`);
      }
      if (mergedRes.data.total_count > 10) {
        lines.push(`_(+${mergedRes.data.total_count - 10} more)_`);
      }
    }
    totalMerged += mergedRes.data.total_count;
    lines.push("");

    // Open PRs.
    const openRes = await gh.octokit.rest.pulls.list({
      owner,
      repo,
      state: "open",
      sort: "created",
      direction: "asc",
      per_page: 30,
    });
    lines.push(`### Open PRs (${openRes.data.length})`);
    if (openRes.data.length === 0) {
      lines.push("_No open PRs._");
    } else {
      for (const pr of openRes.data.slice(0, 10)) {
        const ageDays = Math.floor(
          (Date.now() - new Date(pr.created_at).getTime()) / (1000 * 60 * 60 * 24)
        );
        const flag = ageDays > 14 ? " ⚠️ stale" : "";
        lines.push(
          `- [#${pr.number}](${pr.html_url}) ${pr.title} — @${pr.user?.login ?? "?"}, ${ageDays}d open${flag}`
        );
      }
      if (openRes.data.length > 10) {
        lines.push(`_(+${openRes.data.length - 10} more)_`);
      }
    }
    totalOpen += openRes.data.length;
    lines.push("");

    // Open issues, just the count and oldest 5 stale/unlabeled.
    const issuesRes = await gh.octokit.rest.issues.listForRepo({
      owner,
      repo,
      state: "open",
      sort: "created",
      direction: "asc",
      per_page: 100,
    });
    const issues = issuesRes.data.filter((i) => !i.pull_request);
    const stale = issues.filter(
      (i) => Date.now() - new Date(i.updated_at).getTime() > 30 * 24 * 60 * 60 * 1000
    );
    const unlabeled = issues.filter((i) => !i.labels || i.labels.length === 0);

    lines.push(`### Issues needing attention`);
    lines.push(`Open: ${issues.length} | Stale (30+ days): ${stale.length} | Un-labeled: ${unlabeled.length}`);
    const toShow = [...new Set([...stale.slice(0, 3), ...unlabeled.slice(0, 3)])].slice(0, 5);
    for (const i of toShow) {
      lines.push(`- [#${i.number}](${i.html_url}) ${i.title}`);
    }
    totalIssues += issues.length;
    lines.push("");
  }

  // Top-level summary header.
  const summary = `**Totals across ${opts.repos.length} repos**: ${totalMerged} merged, ${totalOpen} open PRs, ${totalIssues} open issues.\n`;
  lines.splice(2, 0, summary);

  // Helpful "what to do next" footer if everything is quiet.
  if (totalMerged === 0 && totalOpen === 0 && totalIssues === 0) {
    lines.push("\n---");
    lines.push("_Everything's quiet across these repos. Possible next moves:_");
    lines.push("- _See PRs you need to review elsewhere: `github_list_review_prs`_");
    lines.push("- _See your own work in flight: `github_list_my_open_prs`_");
    lines.push("- _Adjust the repos this digest covers in your plugin config (`defaultRepos`)._");
  } else if (totalMerged === 0) {
    lines.push("\n---");
    lines.push("_No merges this week — work is in flight but nothing has shipped yet._");
  }

  return lines.join("\n");
}
