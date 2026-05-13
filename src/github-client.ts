/**
 * Thin wrapper around Octokit that adds:
 * - Lazy authentication (so missing tokens fail at call time, not load time)
 * - Repo string parsing ('owner/repo' → { owner, repo })
 * - Friendly error translation (rate limits, 401s, missing repos)
 * - Convenience helpers for cross-repo queries used by the digest and review-PR tools
 *
 * For v0.2.0 this is Personal Access Token only.
 * v0.3 will add GitHub App auth via @octokit/auth-app.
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
  /** Wraps any async op with friendly error translation; rethrows a clean Error. */
  withFriendlyErrors<T>(op: () => Promise<T>, context: string): Promise<T>;
}

export function createGitHubClient(opts: GitHubClientOptions): GitHubClient {
  const octokit = new Octokit({
    auth: opts.token,
    userAgent: "openclaw-plugin-github-workflow/0.2.0",
  });

  let cachedUser: string | undefined;

  return {
    octokit,

    async getAuthenticatedUser(): Promise<string> {
      if (cachedUser) return cachedUser;
      try {
        const { data } = await octokit.rest.users.getAuthenticated();
        cachedUser = data.login;
        return cachedUser;
      } catch (err: any) {
        if (err?.status === 401) {
          throw new Error(
            "GitHub auth failed (401). Your token may be invalid, expired, or missing the `read:user` scope. " +
              "Generate a new token at github.com/settings/tokens with scopes: repo, read:user."
          );
        }
        throw err;
      }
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

    async withFriendlyErrors<T>(op: () => Promise<T>, context: string): Promise<T> {
      try {
        return await op();
      } catch (err: any) {
        const status = err?.status;
        if (status === 401) {
          throw new Error(
            `GitHub auth failed during ${context}. Token is invalid or expired. Generate a new one at github.com/settings/tokens with scopes: repo, read:user.`
          );
        }
        if (status === 403) {
          // Distinguish rate limit from permission denied.
          const isRateLimit = err?.response?.headers?.["x-ratelimit-remaining"] === "0";
          if (isRateLimit) {
            const reset = err?.response?.headers?.["x-ratelimit-reset"];
            const resetTime = reset ? new Date(parseInt(reset, 10) * 1000).toISOString() : "soon";
            throw new Error(
              `GitHub rate limit hit during ${context}. Try again after ${resetTime}, or set up a GitHub App for higher limits (planned in v0.3).`
            );
          }
          throw new Error(
            `Permission denied during ${context}. The token doesn't have access to this resource. Verify the token's scopes and that you have access to the target repo.`
          );
        }
        if (status === 404) {
          throw new Error(
            `Not found during ${context}. The repo, PR, or issue you specified doesn't exist, or the token doesn't have access to it.`
          );
        }
        if (status === 422) {
          throw new Error(
            `Validation error from GitHub during ${context}: ${err?.message ?? "unknown reason"}. Check your inputs (refs, numbers, etc.).`
          );
        }
        // Unknown error — surface the original message but cleaned up.
        const msg = err?.message ?? String(err);
        throw new Error(`Error during ${context}: ${msg}`);
      }
    },
  };
}
