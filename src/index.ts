/**
 * GitHub Workflow plugin for OpenClaw
 *
 * Registers six agent tools:
 *   1. github_list_review_prs - list PRs across configured repos that need my review
 *   2. github_summarize_pr - summarize a PR with risk signals and review questions
 *   3. github_list_my_open_prs - list PRs opened by the authenticated user
 *   4. github_triage_issues - surface stale, busy, or unlabeled issues in a repo
 *   5. github_release_notes - generate release notes between two refs
 *   6. github_weekly_digest - summarize what shipped and what is stuck this week
 *
 * Auth: Personal Access Token via environment variable (default GITHUB_TOKEN).
 * Required PAT scopes: repo (private), public_repo (public), read:user.
 */

import {
  readNumberParam,
  readStringArrayParam,
  readStringParam,
  type OpenClawPluginDefinition,
} from "openclaw/plugin-sdk/core";
import { textResult } from "openclaw/plugin-sdk/tool-results";
import { Type } from "@sinclair/typebox";
import { createGitHubClient } from "./github-client.js";
import { listReviewPrs } from "./tools/list_review_prs.js";
import { listMyOpenPrs } from "./tools/list_my_open_prs.js";
import { summarizePr } from "./tools/summarize_pr.js";
import { triageIssues } from "./tools/triage_issues.js";
import { releaseNotes } from "./tools/release_notes.js";
import { weeklyDigest } from "./tools/weekly_digest.js";

const plugin: OpenClawPluginDefinition = {
  id: "github-workflow",
  name: "GitHub Workflow",

  register(api) {
    const pluginConfig = api.pluginConfig ?? {};
    const authConfig = asToolParamsRecord(pluginConfig.auth);
    const tokenEnv = readStringParam(authConfig, "tokenEnv") ?? "GITHUB_TOKEN";
    const token = process.env[tokenEnv];

    if (!token) {
      api.logger.warn(
        `[github-workflow] No token found in env var "${tokenEnv}". ` +
          `Tools will return auth errors until a PAT is set. Required scopes: repo, read:user.`
      );
    }

    const gh = createGitHubClient({ token });
    const defaultRepos = readStringArrayParam(pluginConfig, "defaultRepos") ?? [];

    // ---- Tool 1: List PRs needing my review ----
    api.registerTool({
      name: "github_list_review_prs",
      label: "List Review Pull Requests",
      description:
        "List open pull requests that the authenticated user has been requested to review, across configured default repos and optionally additional repos. Returns PR title, author, age, repo, URL, and a one-line risk hint.",
      parameters: Type.Object({
        repos: Type.Optional(
          Type.Array(Type.String(), {
            description:
              "Optional override of default repos. Format: 'owner/repo'. If omitted, uses plugin config defaultRepos.",
          })
        ),
        maxAgeDays: Type.Optional(
          Type.Number({
            description: "Filter to PRs opened within this many days. Default: 30.",
            default: 30,
          })
        ),
      }),
      async execute(_id, params) {
        const values = asToolParamsRecord(params);
        const repos = readStringArrayParam(values, "repos") ?? defaultRepos;
        const result = await gh.withFriendlyErrors(
          () =>
            listReviewPrs(gh, {
              repos,
              maxAgeDays: readNumberParam(values, "maxAgeDays", { positiveInteger: true }) ?? 30,
            }),
          "list_review_prs"
        );
        return textResult(result, {});
      },
    });

    // ---- Tool 2: Summarize a single PR ----
    api.registerTool({
      name: "github_summarize_pr",
      label: "Summarize Pull Request",
      description:
        "Summarize a pull request. Returns: what changed (files and intent), risk areas (auth, migrations, public APIs, large diffs), and 3-5 suggested review questions to ask the author. If prNumber is omitted, summarizes the most recently opened PR in the repo (handy for 'summarize the latest PR in X').",
      parameters: Type.Object({
        repo: Type.String({
          description: "Repository in 'owner/repo' format.",
        }),
        prNumber: Type.Optional(
          Type.Number({
            description:
              "Pull request number. If omitted, the most recently opened PR in the repo is used.",
          })
        ),
        depth: Type.Optional(
          Type.Union([Type.Literal("quick"), Type.Literal("standard"), Type.Literal("deep")], {
            description:
              "How much detail to include. 'quick' = title + intent + risk flags. 'standard' = adds file groups and review questions. 'deep' = adds per-file commentary on the largest changes.",
            default: "standard",
          })
        ),
      }),
      async execute(_id, params) {
        const values = asToolParamsRecord(params);
        const repo = readStringParam(values, "repo", { required: true });
        const prNumber = readNumberParam(values, "prNumber", { positiveInteger: true });
        const depth = readSummaryDepth(values);
        const result = await gh.withFriendlyErrors(
          () =>
            summarizePr(gh, {
              repo,
              prNumber,
              depth,
            }),
          `summarize_pr(${repo}${prNumber ? `#${prNumber}` : " latest"})`
        );
        return textResult(result, {});
      },
    });

    // ---- Tool 2b (new in 0.2): List PRs I opened ----
    api.registerTool({
      name: "github_list_my_open_prs",
      label: "List My Open Pull Requests",
      description:
        "List pull requests opened by the authenticated user across configured repos. Different from github_list_review_prs, which shows PRs others opened that need YOUR review. This is YOUR own work in flight. Groups by status: awaiting review, in review, draft, stale.",
      parameters: Type.Object({
        repos: Type.Optional(
          Type.Array(Type.String(), {
            description:
              "Optional override of default repos. If omitted, uses plugin config defaultRepos.",
          })
        ),
        staleAfterDays: Type.Optional(
          Type.Number({
            description: "Flag PRs as stale if no activity in this many days. Default: 14.",
            default: 14,
          })
        ),
      }),
      async execute(_id, params) {
        const values = asToolParamsRecord(params);
        const repos = readStringArrayParam(values, "repos") ?? defaultRepos;
        const result = await gh.withFriendlyErrors(
          () =>
            listMyOpenPrs(gh, {
              repos,
              staleAfterDays: readNumberParam(values, "staleAfterDays", { positiveInteger: true }) ?? 14,
            }),
          "list_my_open_prs"
        );
        return textResult(result, {});
      },
    });

    // ---- Tool 3: Triage issues in a repo ----
    api.registerTool({
      name: "github_triage_issues",
      label: "Triage GitHub Issues",
      description:
        "Surface issues in a repo that need attention: stale (no activity in N days), un-triaged (no labels), high-comment heat, or assigned to me. Returns a categorized list with URLs and quick-action suggestions.",
      parameters: Type.Object({
        repo: Type.String({
          description: "Repository in 'owner/repo' format.",
        }),
        staleAfterDays: Type.Optional(
          Type.Number({
            description: "Consider issues stale if no activity for this many days. Default: 30.",
            default: 30,
          })
        ),
        includeAssignedToMe: Type.Optional(
          Type.Boolean({
            description: "Include a section for issues assigned to the authenticated user. Default: true.",
            default: true,
          })
        ),
      }),
      async execute(_id, params) {
        const values = asToolParamsRecord(params);
        const repo = readStringParam(values, "repo", { required: true });
        const result = await gh.withFriendlyErrors(
          () =>
            triageIssues(gh, {
              repo,
              staleAfterDays: readNumberParam(values, "staleAfterDays", { positiveInteger: true }) ?? 30,
              includeAssignedToMe: readOptionalBoolean(values, "includeAssignedToMe") ?? true,
            }),
          `triage_issues(${repo})`
        );
        return textResult(result, {});
      },
    });

    // ---- Tool 4: Release notes between refs ----
    api.registerTool({
      name: "github_release_notes",
      label: "Generate Release Notes",
      description:
        "Generate human-readable release notes for the commits between two refs (tags, branches, or SHAs). Groups changes by type (features, fixes, breaking, internal), pulls PR titles where available, and produces both a short summary and a full Markdown release note.",
      parameters: Type.Object({
        repo: Type.String({ description: "Repository in 'owner/repo' format." }),
        base: Type.String({ description: "Base ref. Usually the previous release tag (e.g., 'v1.2.0')." }),
        head: Type.String({
          description: "Head ref. Usually 'main' or the new release tag (e.g., 'v1.3.0').",
        }),
        style: Type.Optional(
          Type.Union(
            [Type.Literal("keepachangelog"), Type.Literal("simple"), Type.Literal("conventional")],
            {
              description:
                "Format style. 'keepachangelog' = Added/Changed/Fixed sections. 'simple' = flat bullet list. 'conventional' = groups by Conventional Commits prefix.",
              default: "keepachangelog",
            }
          )
        ),
      }),
      async execute(_id, params) {
        const values = asToolParamsRecord(params);
        const repo = readStringParam(values, "repo", { required: true });
        const base = readStringParam(values, "base", { required: true });
        const head = readStringParam(values, "head", { required: true });
        const style = readReleaseNotesStyle(values);
        const result = await gh.withFriendlyErrors(
          () =>
            releaseNotes(gh, {
              repo,
              base,
              head,
              style,
            }),
          `release_notes(${repo} ${base}...${head})`
        );
        return textResult(result, {});
      },
    });

    // ---- Tool 5: Weekly digest ----
    api.registerTool({
      name: "github_weekly_digest",
      label: "Generate Weekly Digest",
      description:
        "Across all configured default repos, produce a 'what shipped this week and what's stuck' digest. Pulls merged PRs from the last 7 days, lists currently open PRs sorted by age, and surfaces any stale or unlabeled issues.",
      parameters: Type.Object({
        repos: Type.Optional(
          Type.Array(Type.String(), {
            description: "Optional override of default repos.",
          })
        ),
        days: Type.Optional(
          Type.Number({
            description: "Lookback window in days. Default: 7.",
            default: 7,
          })
        ),
      }),
      async execute(_id, params) {
        const values = asToolParamsRecord(params);
        const repos = readStringArrayParam(values, "repos") ?? defaultRepos;
        if (repos.length === 0) {
          return textResult(
            "No repos configured. Add some to `plugins.github-workflow.defaultRepos` in your OpenClaw config, " +
              "or pass the `repos` parameter to this tool.",
            {}
          );
        }
        const result = await gh.withFriendlyErrors(
          () =>
            weeklyDigest(gh, {
              repos,
              days: readNumberParam(values, "days", { positiveInteger: true }) ?? 7,
            }),
          "weekly_digest"
        );
        return textResult(result, {});
      },
    });

    api.logger.info(
      `[github-workflow] Registered 6 tools. Default repos: ${defaultRepos.length}. ` +
        `Auth: ${token ? "OK" : "MISSING"}.`
    );
  },
};

function readOptionalBoolean(values: Record<string, unknown>, key: string): boolean | undefined {
  const value = values[key];
  return typeof value === "boolean" ? value : undefined;
}

function asToolParamsRecord(params: unknown): Record<string, unknown> {
  return typeof params === "object" && params !== null && !Array.isArray(params)
    ? (params as Record<string, unknown>)
    : {};
}

function readSummaryDepth(values: Record<string, unknown>): "quick" | "standard" | "deep" {
  const value = readStringParam(values, "depth");
  return value === "quick" || value === "deep" ? value : "standard";
}

function readReleaseNotesStyle(
  values: Record<string, unknown>
): "keepachangelog" | "simple" | "conventional" {
  const value = readStringParam(values, "style");
  return value === "simple" || value === "conventional" ? value : "keepachangelog";
}

export default plugin;
