/**
 * Thin wrapper around Octokit that adds:
 * - Lazy authentication (so missing tokens fail at call time, not load time)
 * - Repo string parsing ('owner/repo' → { owner, repo })
 * - Convenience helpers for cross-repo queries used by the digest and review-PR tools
 *
 * For v0.1.0 this is Personal Access Token only.
 * v0.2 will add GitHub App auth via @octokit/auth-app.
 */

import { Octokit } from "@octokit/rest";

export interface GitHubClientOptions {
  token?: string;
}

export interface RepoSpec {
  owner: string;
  repo: string;
}

export interface GitHubClient {
  octokit: Octokit;
  getAuthenticatedUser(): Promise<string>;
  parseRepo(spec: string): RepoSpec;
}

export function createGitHubClient(opts: GitHubClientOptions): GitHubClient {
  const octokit = new Octokit({
    auth: opts.token,
    userAgent: "openclaw-plugin-github-workflow/0.1.0",
  });

  let cachedUser: string | undefined;

  return {
    octokit,

    async getAuthenticatedUser(): Promise<string> {
      if (cachedUser) return cachedUser;
      const { data } = await octokit.rest.users.getAuthenticated();
      cachedUser = data.login;
      return cachedUser;
    },

    parseRepo(spec: string): RepoSpec {
      const trimmed = spec.trim();
      const parts = trimmed.split("/");
      if (parts.length !== 2 || !parts[0] || !parts[1]) {
        throw new Error(
          `Invalid repo spec: "${spec}". Expected 'owner/repo' format (e.g., 'chris-openclaw/github-workflow').`
        );
      }
      return { owner: parts[0], repo: parts[1] };
    },
  };
}
