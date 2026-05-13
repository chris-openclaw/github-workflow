# Development Guide

This is the developer-facing doc. README.md is for users; this file is for you (and future contributors).

---

## What's in this folder

```
github-workflow/
├── openclaw.plugin.json       # Native OpenClaw manifest
├── package.json               # npm package metadata + dependencies
├── tsconfig.json              # TypeScript compiler config (see below)
├── README.md                  # User-facing docs
├── CHANGELOG.md               # Version history
├── DEVELOPMENT.md             # This file
├── .gitignore                 # Excludes node_modules, .env, etc.
├── src/
│   ├── index.ts               # Plugin entry; registers tools via register(api)
│   ├── github-client.ts       # Octokit wrapper with lazy auth
│   └── tools/
│       ├── list_review_prs.ts
│       ├── summarize_pr.ts
│       ├── triage_issues.ts
│       ├── release_notes.ts
│       └── weekly_digest.ts
└── skills/
    └── github-workflow/
        └── SKILL.md            # Companion skill: tells the LLM when/how to use the tools
```

---

## Local development setup

### 1. Install Node.js (LTS recommended)

If you don't have Node, install it: `winget install OpenJS.NodeJS.LTS` on Windows.

Verify:
```bash
node --version    # Expect v20.x or v22.x
npm --version
```

### 2. Install dependencies

From this folder:
```bash
cd plugins/github-workflow
npm install
```

This pulls in `@octokit/rest` and `@sinclair/typebox`. `openclaw` itself is a peer dependency — you don't need to install it here; OpenClaw provides it at runtime.

### 3. Set the GITHUB_TOKEN env var

See README.md for details. Quick version:
```bash
export GITHUB_TOKEN=ghp_yourTokenHere    # macOS/Linux
$env:GITHUB_TOKEN = "ghp_yourTokenHere"  # PowerShell session-only
```

### 4. Install the plugin locally in OpenClaw

OpenClaw can install a plugin from a local folder:

```bash
openclaw plugins install ./plugins/github-workflow
```

Or, more commonly during development, point OpenClaw at the folder via config:

```jsonc
{
  "plugins": {
    "load": {
      "paths": ["./plugins/github-workflow"]
    }
  }
}
```

Then restart:
```bash
openclaw gateway restart
```

Check it loaded:
```bash
openclaw plugins inspect github-workflow
```

You should see five registered tools.

---

## How OpenClaw loads this plugin

OpenClaw uses **jiti** to load TypeScript modules at runtime — no separate build step needed. The flow:

1. OpenClaw reads `openclaw.plugin.json` to discover the plugin.
2. It loads `src/index.ts` via jiti (which compiles TS in-memory).
3. Our `register(api)` function runs and calls `api.registerTool(...)` five times.
4. The agent now has access to the tools by name in its tool palette.
5. The companion skill (`skills/github-workflow/SKILL.md`) tells the agent how to use them.

No `tsc` build step. No `dist/` folder. The `.ts` files are the source of truth.

---

## Testing the tools

The cleanest way to test is via the OpenClaw Control UI or a connected channel:

1. Restart gateway: `openclaw gateway restart`
2. Open dashboard: `openclaw dashboard`
3. Ask things like:
   - "What PRs need my review?"
   - "Summarize PR #1 in chris-openclaw/ministry-weekly."
   - "Generate release notes for chris-openclaw/podcast-pipeline between v1.0.0 and v1.1.0."

Watch the gateway logs for tool calls and errors:
```bash
openclaw gateway logs --follow
```

For deeper debugging, log inside the tool implementations using `api.logger.info(...)` (passed through `register`).

---

## Manual tool invocation (without the agent)

You can call any registered tool directly via gateway RPC:
```bash
openclaw rpc tools.execute --name github_list_review_prs --params '{}'
```

Useful for verifying a tool works before relying on the LLM to call it correctly.

---

## Path to first publish

1. ✅ Scaffold complete (this commit)
2. **Implement and test locally** — install in your dev OpenClaw, make sure each tool returns clean output against your real repos
3. **Write evals** — create `evals/evals.json` with 3-5 test prompts per tool (similar to your skill evals)
4. **Push to GitHub** — `github.com/chris-openclaw/github-workflow` as a new repo
5. **Publish to ClawHub** — `clawhub publish ./plugins/github-workflow`
   - First-time plugins go through ClawHub's review (sometimes; check current policy)
   - The plugin appears at `clawhub.ai/plugins/github-workflow`

---

## Known TODOs for v0.1 → v0.2

- [ ] Add `tsconfig.json` (jiti is forgiving but type-checking with `tsc --noEmit` in CI would help)
- [ ] Add `evals/evals.json` with prompts for each tool
- [ ] Pagination for `triage_issues` (currently caps at 100 issues)
- [ ] Pagination for `release_notes` (compare API has a 250-commit limit per call)
- [ ] Rate-limit handling (Octokit has built-in retry plugins; haven't wired them in yet)
- [ ] Webhook receiver to enable real-time triggers
- [ ] GitHub App auth path
- [ ] `github_post_review` tool with approval gating (write capability, must be behind explicit user confirmation)

---

## Architecture notes

**Why a thin Octokit wrapper instead of using Octokit directly?**
- Lets us add caching, rate-limit handling, and auth method switching (PAT vs App) in one place later
- Makes tools more testable — we can mock `GitHubClient` instead of mocking Octokit

**Why is the agent guidance in a SKILL.md instead of inside the plugin code?**
- OpenClaw plugins can ship skills via the `skills/` directory in the manifest. The skill is loaded and applied automatically when the plugin is enabled. This separates the tool *interface* (code) from the tool *usage policy* (markdown). Easier to iterate on tone and trigger logic without touching code.

**Why are tool outputs Markdown strings instead of structured JSON?**
- The agent reads the output and reformats it for the user anyway. Pre-formatted Markdown is friendlier to skim during development and works fine for LLM consumption. We can switch to JSON later if we need structured chaining between tools, but Markdown is the right v0.1 choice.
