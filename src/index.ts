/**
 * GitHub Workflow plugin for OpenClaw
 *
 * Registers five agent tools:
 *   1. github_list_review_prs    — list PRs across configured repos that need my review
 *   2. github_summarize_pr        — summarize a single PR with risk signals and review questions
 *   3. github_triage_issues       — surface stale, busy, or unlabeled issues in a repo
 *   4. github_release_notes       — generate release notes between two refs (tags or branches)
 *   5. github_weekly_digest       — across configured repos, "what shipped" and "what's stuck" this week
 *
 * Auth: Personal Access Token via environment variable (default GITHUB_TOKEN).
 * Required PAT scopes: repo (private), public_repo (public), read:user.
 */

import type { OpenClawPluginDefinition } from "openclaw/plugin-sdk";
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
    // Resolve config defensively — different OpenClaw versions expose config differently.
    // Try the documented plugins.entries.<id>.config path; fall back to a flatter path;
    // fall back to env-only defaults if neither is available.
    let pluginConfig: any = {};
    try {
      const cfg: any = (api as any).config;
      if (cfg) {
        if (typeof cfg.get === "function") {
          pluginConfig =
            cfg.get("plugins.entries.github-workflow.config") ??
            cfg.get("plugins.github-workflow") ??
            {};
        } else if (typeof cfg === "object") {
          // If config is a plain object, try nested access.
          pluginConfig =
            cfg?.plugins?.entries?.["github-workflow"]?.config ??
            cfg?.plugins?.["github-workflow"] ??
            {};
        }
      }
    } catch (err) {
      (api as any).logger?.warn?.(`[github-workflow] Failed to read plugin config: ${err}`);
    }

    const tokenEnv: string = pluginConfig?.auth?.tokenEnv ?? "GITHUB_TOKEN";
    const token = process.env[tokenEnv];

    if (!token) {
      (api as any).logger?.warn?.(
        `[github-workflow] No token found in env var "${tokenEnv}". ` +
          `Tools will return auth errors until a PAT is set. Required scopes: repo, read:user.`
      );
    }

    const gh = createGitHubClient({ token });
    const defaultRepos: string[] = pluginConfig?.defaultRepos ?? [];

    // ---- Tool 1: List PRs needing my review ----
    api.registerTool({
      name: "github_list_review_prs",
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
        const repos = params.repos ?? defaultRepos;
        const result = await gh.withFriendlyErrors(
          () =>
            listReviewPrs(gh, {
              repos,
              maxAgeDays: params.maxAgeDays ?? 30,
            }),
          "list_review_prs"
        );
        return { content: [{ type: "text", text: result }] };
      },
    });

    // ---- Tool 2: Summarize a single PR ----
    api.registerTool({
      name: "github_summarize_pr",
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
        const result = await gh.withFriendlyErrors(
          () =>
            summarizePr(gh, {
              repo: params.repo,
              prNumber: params.prNumber,
              depth: params.depth ?? "standard",
            }),
          `summarize_pr(${params.repo}${params.prNumber ? `#${params.prNumber}` : " latest"})`
        );
        return { content: [{ type: "text", text: result }] };
      },
    });

    // ---- Tool 2b (new in 0.2): List PRs I opened ----
    api.registerTool({
      name: "github_list_my_open_prs",
      description:
        "List pull requests opened by the authenticated user across configured repos. Different from github_list_review_prs which shows PRs others opened that need YOUR review — this is YOUR own work in flight. Groups by status: awaiting review, in review, draft, stale.",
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
        const repos = params.repos ?? defaultRepos;
        const result = await gh.withFriendlyErrors(
          () =>
            listMyOpenPrs(gh, {
              repos,
              staleAfterDays: params.staleAfterDays ?? 14,
            }),
          "list_my_open_prs"
        );
        return { content: [{ type: "text", text: result }] };
      },
    });

    // ---- Tool 3: Triage issues in a repo ----
    api.registerTool({
      name: "github_triage_issues",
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
        const result = await gh.withFriendlyErrors(
          () =>
            triageIssues(gh, {
              repo: params.repo,
              staleAfterDays: params.staleAfterDays ?? 30,
              includeAssignedToMe: params.includeAssignedToMe ?? true,
            }),
          `triage_issues(${params.repo})`
        );
        return { content: [{ type: "text", text: result }] };
      },
    });

    // ---- Tool 4: Release notes between refs ----
    api.registerTool({
      name: "github_release_notes",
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
        const result = await gh.withFriendlyErrors(
          () =>
            releaseNotes(gh, {
              repo: params.repo,
              base: params.base,
              head: params.head,
              style: params.style ?? "keepachangelog",
            }),
          `release_notes(${params.repo} ${params.base}...${params.head})`
        );
        return { content: [{ type: "text", text: result }] };
      },
    });

    // ---- Tool 5: Weekly digest ----
    api.registerTool({
      name: "github_weekly_digest",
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
        const repos = params.repos ?? defaultRepos;
        if (repos.length === 0) {
          return {
            content: [
              {
                type: "text",
                text:
                  "No repos configured. Add some to `plugins.github-workflow.defaultRepos` in your OpenClaw config, " +
                  "or pass the `repos` parameter to this tool.",
              },
            ],
          };
        }
        const result = await gh.withFriendlyErrors(
          () =>
            weeklyDigest(gh, {
              repos,
              days: params.days ?? 7,
            }),
          "weekly_digest"
        );
        return { content: [{ type: "text", text: result }] };
      },
    });

    (api as any).logger?.info?.(
      `[github-workflow] Registered 6 tools. Default repos: ${defaultRepos.length}. ` +
        `Auth: ${token ? "OK" : "MISSING"}.`
    );
  },
};

export default plugin;
