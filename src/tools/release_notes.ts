/**
 * github_release_notes
 *
 * Generates release notes for the commit range between two refs. Uses the
 * compare API to get commits, then pulls PR titles where commits are merge
 * commits or have associated PRs.
 *
 * Three output styles:
 *   - keepachangelog: groups by Added/Changed/Fixed/Removed sections (Conventional Commits aware)
 *   - simple:        flat bullet list
 *   - conventional:  groups strictly by Conventional Commits prefix
 */

import type { GitHubClient } from "../github-client.js";

export interface ReleaseNotesOptions {
  repo: string;
  base: string;
  head: string;
  style: "keepachangelog" | "simple" | "conventional";
}

interface Entry {
  message: string;
  prNumber?: number;
  author?: string;
  sha: string;
  type: string;
}

export async function releaseNotes(
  gh: GitHubClient,
  opts: ReleaseNotesOptions
): Promise<string> {
  const { owner, repo } = gh.parseRepo(opts.repo);

  const { data } = await gh.octokit.rest.repos.compareCommitsWithBasehead({
    owner,
    repo,
    basehead: `${opts.base}...${opts.head}`,
    per_page: 100,
  });

  if (data.commits.length === 0) {
    return `No commits between ${opts.base} and ${opts.head} in ${opts.repo}.`;
  }

  // Convert commits into entries with type detection.
  const entries: Entry[] = data.commits.map((c) => {
    const firstLine = c.commit.message.split("\n")[0];
    const prMatch = firstLine.match(/#(\d+)\)?$/);
    const conventionalMatch = firstLine.match(/^(\w+)(\([^)]+\))?!?:\s*(.+)/);

    return {
      message: conventionalMatch ? conventionalMatch[3] : firstLine,
      prNumber: prMatch ? parseInt(prMatch[1], 10) : undefined,
      author: c.author?.login,
      sha: c.sha.slice(0, 7),
      type: classifyCommit(firstLine),
    };
  });

  const lines: string[] = [];
  lines.push(`# Release Notes: ${opts.base} → ${opts.head}`);
  lines.push(`_${entries.length} commits in ${opts.repo}_\n`);

  if (opts.style === "simple") {
    lines.push("## Changes");
    for (const e of entries) {
      lines.push(`- ${formatEntry(e)}`);
    }
  } else if (opts.style === "conventional") {
    const groups = groupBy(entries, (e) => e.type);
    const order = ["feat", "fix", "perf", "refactor", "docs", "test", "build", "ci", "chore", "revert", "other"];
    for (const type of order) {
      const group = groups[type];
      if (!group || group.length === 0) continue;
      lines.push(`## ${labelForConventionalType(type)} (${group.length})`);
      for (const e of group) lines.push(`- ${formatEntry(e)}`);
      lines.push("");
    }
  } else {
    // keepachangelog
    const groups = {
      Added: entries.filter((e) => e.type === "feat"),
      Changed: entries.filter((e) => ["refactor", "perf", "style"].includes(e.type)),
      Fixed: entries.filter((e) => e.type === "fix"),
      Removed: entries.filter((e) => /\bremove(d|s)?\b/i.test(e.message)),
      Internal: entries.filter((e) => ["chore", "build", "ci", "test", "docs"].includes(e.type)),
      Other: entries.filter(
        (e) => !["feat", "fix", "refactor", "perf", "style", "chore", "build", "ci", "test", "docs"].includes(e.type)
      ),
    };
    for (const [section, list] of Object.entries(groups)) {
      if (list.length === 0) continue;
      lines.push(`## ${section}`);
      for (const e of list) lines.push(`- ${formatEntry(e)}`);
      lines.push("");
    }
  }

  // Always include contributor list at the end.
  const authors = new Set<string>();
  for (const e of entries) if (e.author) authors.add(e.author);
  if (authors.size > 0) {
    lines.push("## Contributors");
    lines.push([...authors].map((a) => `@${a}`).join(", "));
  }

  return lines.join("\n");
}

function classifyCommit(message: string): string {
  const conventional = message.match(/^(\w+)(\([^)]+\))?!?:/);
  if (conventional) return conventional[1].toLowerCase();
  const lower = message.toLowerCase();
  if (/\b(fix|bugfix|patch)\b/.test(lower)) return "fix";
  if (/\b(add|new|feature|implement)\b/.test(lower)) return "feat";
  if (/\b(refactor|rework|cleanup)\b/.test(lower)) return "refactor";
  if (/\b(docs|readme|documentation)\b/.test(lower)) return "docs";
  if (/\b(test|spec)\b/.test(lower)) return "test";
  if (/\b(deps|dependency|upgrade|bump)\b/.test(lower)) return "build";
  return "other";
}

function labelForConventionalType(type: string): string {
  const labels: Record<string, string> = {
    feat: "Features",
    fix: "Bug fixes",
    perf: "Performance",
    refactor: "Refactoring",
    docs: "Documentation",
    test: "Tests",
    build: "Build",
    ci: "CI",
    chore: "Chores",
    revert: "Reverts",
    other: "Other",
  };
  return labels[type] ?? type;
}

function formatEntry(e: Entry): string {
  const pr = e.prNumber ? ` (#${e.prNumber})` : ` ([${e.sha}])`;
  const author = e.author ? ` — @${e.author}` : "";
  return `${e.message}${pr}${author}`;
}

function groupBy<T, K extends string | number>(arr: T[], fn: (x: T) => K): Record<K, T[]> {
  const out = {} as Record<K, T[]>;
  for (const item of arr) {
    const key = fn(item);
    if (!out[key]) out[key] = [];
    out[key].push(item);
  }
  return out;
}
