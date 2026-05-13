/**
 * github_summarize_pr
 *
 * Pulls a single PR's metadata, diff stats, and file changes, then returns a
 * structured Markdown summary the agent can read or reformat for the user.
 *
 * The agent (the LLM) is responsible for the final narrative; this tool's job
 * is to deliver clean, structured GitHub data so the agent doesn't have to
 * fish through raw API responses.
 */

import type { GitHubClient } from "../github-client.js";

export interface SummarizePrOptions {
  repo: string;
  prNumber?: number; // optional in v0.2; if missing, the latest open PR is used
  depth: "quick" | "standard" | "deep";
}

export async function summarizePr(
  gh: GitHubClient,
  opts: SummarizePrOptions
): Promise<string> {
  const { owner, repo } = gh.parseRepo(opts.repo);

  // If no PR number was given, find the latest open PR in the repo.
  let prNumber = opts.prNumber;
  if (prNumber == null) {
    const latestRes = await gh.octokit.rest.pulls.list({
      owner,
      repo,
      state: "open",
      sort: "created",
      direction: "desc",
      per_page: 1,
    });
    if (latestRes.data.length === 0) {
      return [
        `No open PRs found in ${opts.repo}.`,
        "",
        "Suggestions:",
        "- Try a specific PR number: `summarize PR #123 in ${repo}`",
        "- Check what shipped recently: `github_weekly_digest`",
        "- See triage candidates: `github_triage_issues`",
      ].join("\n");
    }
    prNumber = latestRes.data[0].number;
  }

  const [prRes, filesRes] = await Promise.all([
    gh.octokit.rest.pulls.get({ owner, repo, pull_number: prNumber }),
    gh.octokit.rest.pulls.listFiles({
      owner,
      repo,
      pull_number: prNumber,
      per_page: 100,
    }),
  ]);

  const pr = prRes.data;
  const files = filesRes.data;

  // Risk-area heuristics from file paths.
  const riskAreas = inferRiskAreasFromFiles(files.map((f) => f.filename));

  // File grouping for the "what changed" section.
  const fileGroups = groupFiles(files);

  const lines: string[] = [];
  lines.push(`# PR #${pr.number}: ${pr.title}`);
  lines.push(`**Author**: @${pr.user?.login ?? "?"} | **Status**: ${pr.draft ? "Draft" : pr.state} | **Base**: ${pr.base.ref} ← **Head**: ${pr.head.ref}`);
  lines.push(`**Stats**: +${pr.additions} / -${pr.deletions} across ${pr.changed_files} files | **URL**: ${pr.html_url}`);
  lines.push("");

  // What changed (always shown).
  lines.push("## What changed");
  if (pr.body) {
    lines.push(`**Author description:**`);
    lines.push(pr.body.split("\n").slice(0, 10).join("\n"));
    if (pr.body.split("\n").length > 10) {
      lines.push(`_(... ${pr.body.split("\n").length - 10} more lines in description)_`);
    }
    lines.push("");
  }

  lines.push(`**Files touched, grouped:**`);
  for (const [group, paths] of Object.entries(fileGroups)) {
    if (paths.length === 0) continue;
    lines.push(`- **${group}** (${paths.length}): ${paths.slice(0, 5).join(", ")}${paths.length > 5 ? `, +${paths.length - 5} more` : ""}`);
  }
  lines.push("");

  // Risk flags (always shown).
  if (riskAreas.length > 0) {
    lines.push("## Risk signals");
    for (const r of riskAreas) lines.push(`- ${r}`);
    lines.push("");
  }

  // Suggested review questions for standard and deep modes.
  if (opts.depth === "standard" || opts.depth === "deep") {
    lines.push("## Suggested review questions");
    const questions = buildReviewQuestions(pr.title, riskAreas, fileGroups);
    for (const q of questions) lines.push(`- ${q}`);
    lines.push("");
  }

  // Per-file detail for deep mode.
  if (opts.depth === "deep") {
    lines.push("## Largest changes (top 5 files)");
    const sorted = [...files].sort((a, b) => b.changes - a.changes).slice(0, 5);
    for (const file of sorted) {
      lines.push(`### ${file.filename}`);
      lines.push(`+${file.additions} / -${file.deletions} (${file.status})`);
      if (file.patch) {
        const preview = file.patch.split("\n").slice(0, 15).join("\n");
        lines.push("```diff");
        lines.push(preview);
        if (file.patch.split("\n").length > 15) lines.push("...");
        lines.push("```");
      }
      lines.push("");
    }
  }

  return lines.join("\n");
}

function inferRiskAreasFromFiles(paths: string[]): string[] {
  const risks: string[] = [];
  const lower = paths.map((p) => p.toLowerCase());

  if (lower.some((p) => /(migration|migrate|schema|\.sql$)/.test(p))) {
    risks.push("**Schema or migration changes** — verify rollback path and concurrent-write safety.");
  }
  if (lower.some((p) => /(auth|login|session|jwt|token|password|oauth)/.test(p))) {
    risks.push("**Auth-related code touched** — check session invalidation, scope changes, and audit logging.");
  }
  if (lower.some((p) => /\.(env|config|secret|credential)/.test(p))) {
    risks.push("**Config or secrets files modified** — ensure no real secrets committed.");
  }
  if (lower.some((p) => /(api|route|endpoint|controller)/.test(p) && !/test/.test(p))) {
    risks.push("**Public API or route changes** — check for breaking changes and version compatibility.");
  }
  if (lower.some((p) => /(package\.json|requirements\.txt|Gemfile|Cargo\.toml|go\.mod)/.test(p))) {
    risks.push("**Dependencies updated** — review changelogs for breaking changes in upgraded packages.");
  }
  if (paths.length > 50) {
    risks.push(`**Large PR (${paths.length} files)** — consider asking for it to be split for easier review.`);
  }
  return risks;
}

function groupFiles(files: { filename: string }[]): Record<string, string[]> {
  const groups: Record<string, string[]> = {
    Source: [],
    Tests: [],
    Config: [],
    Docs: [],
    Other: [],
  };
  for (const f of files) {
    const p = f.filename.toLowerCase();
    if (/(test|spec)/.test(p)) groups.Tests.push(f.filename);
    else if (/\.(md|txt|rst)$/.test(p) || /docs?\//.test(p)) groups.Docs.push(f.filename);
    else if (/\.(json|yml|yaml|toml|ini|env|config)/.test(p) && !/package\.json$/.test(p)) groups.Config.push(f.filename);
    else if (/\.(ts|tsx|js|jsx|py|rb|go|rs|java|c|cpp|cs|php)$/.test(p)) groups.Source.push(f.filename);
    else groups.Other.push(f.filename);
  }
  return groups;
}

function buildReviewQuestions(
  title: string,
  risks: string[],
  fileGroups: Record<string, string[]>
): string[] {
  const questions: string[] = [];

  // Always-ask questions
  if (fileGroups.Tests.length === 0 && fileGroups.Source.length > 0) {
    questions.push("There are source changes but no tests in this PR. Are tests covered elsewhere, or should they be added?");
  } else if (fileGroups.Tests.length > 0) {
    questions.push(`What's the test strategy here? Are the ${fileGroups.Tests.length} test changes covering happy path only, or also edge cases?`);
  }

  // Risk-driven questions
  if (risks.some((r) => r.includes("Schema or migration"))) {
    questions.push("How are existing rows backfilled, and what's the rollback plan if the migration fails mid-deploy?");
  }
  if (risks.some((r) => r.includes("Auth-related"))) {
    questions.push("Does this change affect existing user sessions or tokens? Will logged-in users need to re-authenticate?");
  }
  if (risks.some((r) => r.includes("Public API"))) {
    questions.push("Is this a breaking change for API consumers? Has the version been bumped?");
  }
  if (risks.some((r) => r.includes("Dependencies"))) {
    questions.push("What's new in the upgraded dependencies, and are any of the changes likely to affect us?");
  }

  // Catch-alls if we don't have many
  if (questions.length < 3) {
    questions.push("What was the alternative approach you considered, and why did you go with this one?");
  }
  if (questions.length < 4) {
    questions.push("What's the most fragile part of this change? Where would a regression most likely show up?");
  }

  return questions.slice(0, 5);
}
