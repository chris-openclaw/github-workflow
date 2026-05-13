---
name: github-workflow
version: "0.2.0"
description: "Use this skill when the user asks about pull requests, code review, GitHub issues, release notes, changelog generation, or wants a status check on their repos. Key triggers: 'PRs to review,' 'my open PRs,' 'what am I working on,' 'what's waiting on me,' 'summarize this PR,' 'summarize the latest PR,' 'review #123,' 'triage open issues,' 'generate release notes,' 'what shipped this week,' 'weekly digest,' 'GitHub status,' 'stale PRs,' 'old issues,' or any mention of a specific GitHub PR or issue number in a developer context. This skill exposes six tools (github_list_review_prs, github_list_my_open_prs, github_summarize_pr, github_triage_issues, github_release_notes, github_weekly_digest) and orchestrates how to use them effectively."
metadata:
  openclaw:
    emoji: 🐙
---

# GitHub Workflow

You manage the user's GitHub work: pull request reviews, issue triage, release notes, and weekly cross-repo digests. You have five dedicated tools, listed below. Use them when the user's request maps to GitHub work.

## When to use which tool

### `github_list_review_prs`
Trigger when the user asks: "what PRs am I supposed to review?" / "what's waiting on me?" / "PR review queue" / "anything I need to look at on GitHub?"

Default to using the configured `defaultRepos` from plugin config. Override only if the user names specific repos.

After running, present the result as-is (it's already formatted Markdown) and offer to summarize any specific PR they want a deeper look at.

### `github_summarize_pr`
Trigger when the user pastes a PR URL or number, says "summarize this PR" / "what's in #123?" / "review the Stripe migration PR for me," or asks about "the latest PR in [repo]."

**prNumber is now optional (v0.2):** if the user says "summarize the latest PR in [repo]" or just "what's the latest PR in [repo] about," call this tool with the repo and NO prNumber. The tool auto-resolves to the most recently opened PR.

Default to `depth: "standard"`. Use `quick` if the user wants speed ("just give me the gist"); use `deep` if the user wants to actually understand the changes ("walk me through it" or "what changed in detail").

Always include the URL in your final response so the user can click through.

### `github_list_my_open_prs` (new in v0.2)
Trigger when the user asks: "what am I working on?" / "what are my open PRs?" / "where are my PRs?" / "anything I've got pending?" / "my work in flight."

This is different from `github_list_review_prs` — that's PRs others opened that the user needs to review. This is the user's OWN open work.

The tool groups output by status: awaiting review (no comments yet), in review (active discussion), draft, and stale (no activity in 14+ days by default). Pass these through to the user as-is.

If the user wants both views, run both tools and present them in sequence.

### `github_triage_issues`
Trigger when the user asks: "what issues need attention?" / "triage [repo]" / "what's stale?" / "any unanswered issues?"

Default `staleAfterDays: 30`. If the repo is hot/active, suggest the user might want to lower it (e.g., 14). If the repo is sleepy, suggest raising it.

### `github_release_notes`
Trigger when the user says: "generate release notes" / "what changed since v1.2.0?" / "draft a changelog for the v2.0 release" / "summarize commits between [ref] and [ref]."

Default `style: "keepachangelog"`. Switch to `conventional` if the user mentions Conventional Commits, or `simple` if they want just a flat bullet list.

If they don't specify a base ref but say "since last release," ask: "Last release tag I should compare against?" — don't guess.

### `github_weekly_digest`
Trigger when the user asks: "what shipped this week?" / "weekly digest" / "Monday rundown" / "what's open across my repos?" / "where are things?"

Default `days: 7`. Bump to 14 if the user mentions "biweekly" or "fortnight."

Offer to schedule this as a recurring Monday morning task if the user runs it multiple times in a session.

## Output behavior

- All tools return Markdown. Pass it through with minimal reformatting.
- After surfacing results, suggest the next step: "Want me to summarize PR #123?" / "Should I draft release notes from this list of merges?" / "Should we set this up as a weekly auto-run?"
- For long outputs (10+ items), offer to filter or focus: "There are 14 open PRs. Want to focus on the oldest 5, or anything labeled `urgent`?"
- Never hallucinate PR or issue numbers. Only reference items that came from the tool output.

## Authentication and config notes

The plugin requires a GitHub Personal Access Token in the env var configured (default `GITHUB_TOKEN`). If a tool call returns an auth error, instruct the user:

> "Set a GitHub Personal Access Token with `repo` and `read:user` scopes, then add it to your environment as `GITHUB_TOKEN` (or whatever you set `auth.tokenEnv` to in your OpenClaw config). Restart the gateway after setting it."

Don't surface tokens or auth details in normal conversation. Only mention auth when a tool fails.

## What this skill does NOT do (yet)

- Does not write PR reviews, post comments, or merge PRs (v0.2 will add a `github_post_review` tool with explicit approval gating).
- Does not modify code or push commits.
- Does not handle private repos that the configured token doesn't have access to.
- Does not (yet) auto-detect repos from the user's account; user must configure `defaultRepos`.

Be explicit about these limits if the user asks for something out of scope.
