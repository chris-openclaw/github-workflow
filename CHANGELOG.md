# Changelog

All notable changes to this plugin will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and this plugin adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [0.2.0] — 2026-05-13

### Added
- **New `github_list_my_open_prs` tool**: lists PRs the authenticated user opened (across configured repos or a custom set), grouped by status: awaiting review, in review, draft, and stale. Different from `github_list_review_prs` which shows PRs others opened that need YOUR review.
- **`github_summarize_pr` accepts a missing/null `prNumber`**: when omitted, the tool resolves to the most recently opened PR in the repo. Enables natural prompts like "summarize the latest PR in chris-openclaw/podcast-pipeline."
- **Friendly error handling** across all tools via a new `withFriendlyErrors` helper in the GitHub client. Translates common GitHub API errors into clear messages:
  - 401: prompts to regenerate the token with the right scopes
  - 403: distinguishes rate limits (with reset time) from permission denials
  - 404: clean "not found or no access" message
  - 422: surfaces the validation reason
- **Better empty-state messages** in `github_list_review_prs` and `github_weekly_digest`: when nothing is found, suggests other tools that might help.
- **Cross-section suggestions** in `github_weekly_digest` when everything is quiet across all repos.

### Changed
- `summarize_pr.parameters.prNumber` is now optional
- Tool count increased from 5 to 6
- Plugin manifest version bumped to 0.2.0; package.json and user-agent string updated to match

### Notes
- "Latest" PR lookup uses `created` sort descending and picks the first open PR. If the repo has no open PRs, the tool returns a friendly message with suggested alternatives.
- The friendly error helper logs only the human-readable message; full stack traces remain in OpenClaw's standard logs for debugging.

## [0.1.1] — 2026-05-13

### Fixed
- Plugin manifest now uses `configSchema` at the top level (was incorrectly nested under `config.schema`)
- Plugin no longer crashes if `api.config.get` is unavailable; falls back gracefully to env-var-only defaults
- All `api.logger` calls now optional-chained so the plugin doesn't fail if the logger surface is missing

## [0.1.0] — 2026-05-13

### Added
- Initial scaffold of the GitHub Workflow plugin
- Five agent tools:
  - `github_list_review_prs`: cross-repo PR review queue with age sort and risk hints
  - `github_summarize_pr`: PR summary with file grouping, risk-area heuristics, and suggested review questions
  - `github_triage_issues`: categorized issue triage (stale, un-triaged, high heat, assigned to me)
  - `github_release_notes`: release notes generation between two refs with three style options (keepachangelog, simple, conventional)
  - `github_weekly_digest`: cross-repo "what shipped + what's stuck" Monday-morning digest
- Companion skill (`github-workflow`) that teaches the agent when to use each tool and how to present results
- Plugin manifest (`openclaw.plugin.json`) with config schema for auth method, default repos, and scheduled digest options
- Personal Access Token authentication (env var, default `GITHUB_TOKEN`)
- Octokit-based GitHub API client wrapper with lazy auth and repo-spec parsing

### Notes
- This is an early release. Not yet published to ClawHub.
- Read-only by design: no posting comments, no merging, no code modification.
- GitHub App auth is planned for v0.2.
- Webhook receiver for real-time PR events is planned for v0.3.
