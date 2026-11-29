/**
 * GitHub import: types shared by the schema, the import logic and the UI.
 * Pure module (no server-only imports).
 *
 * CONTRACT (orchestrator, plan-v1 C1). Only the snapshot shape is fixed now;
 * the client interface, fixture and proposal rules are added in task G1.
 */

/** One of the user's own public, non-fork repositories, as GitHub reported it. */
export type GithubRepoSnapshot = {
  /** GitHub's numeric repo id, as a string (stable across renames). */
  id: string;
  name: string;
  /** "owner/name". */
  fullName: string;
  /** GitHub's own description, verbatim, or null. Never rewritten. */
  description: string | null;
  htmlUrl: string;
  /** Bytes per language, from GET /repos/{owner}/{repo}/languages. */
  languages: Record<string, number>;
  /** Technologies detected from manifest files (package.json, go.mod, …). */
  technologies: string[];
  topics: string[];
  /** ISO timestamps from GitHub. */
  createdAt: string;
  pushedAt: string | null;
  archived: boolean;
};
