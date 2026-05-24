import { Context } from "probot";
import semver from "semver";

/**
 * Shared utility: fetch a file from a repo, return its content and SHA.
 */
export async function fetchFileContent(
  octokit: Context["octokit"],
  owner: string,
  repo: string,
  path: string,
  ref?: string,
): Promise<{ content: string; sha: string } | null> {
  try {
    const response = await octokit.rest.repos.getContent({
      owner,
      repo,
      path,
      ...(ref ? { ref } : {}),
    });

    if (Array.isArray(response.data) || response.data.type !== "file") {
      return null;
    }

    const content = Buffer.from(response.data.content ?? "", "base64").toString(
      "utf-8",
    );

    return { content, sha: response.data.sha };
  } catch {
    return null;
  }
}

/**
 * Replace a YAML key's value in a file content string.
 * Supports the last segment of a dot-notation key (e.g., "image.tag" → matches "tag:").
 */
export function replaceYamlValue(
  content: string,
  key: string,
  newValue: string,
): string | null {
  const keyParts = key.split(".");
  const lastKey = keyParts[keyParts.length - 1];
  const pattern = new RegExp(`(^\\s*${lastKey}:\\s*)(.+)$`, "m");

  if (!pattern.test(content)) return null;

  const updated = content.replace(pattern, `$1${newValue}`);
  return updated === content ? null : updated;
}

/**
 * Patch-bump the chart version and set appVersion in Chart.yaml content.
 */
export function updateChartYaml(
  content: string,
  appVersion: string,
): string | null {
  let updated = content;

  // Patch-bump version
  const versionMatch = updated.match(/^(version:\s*)(.+)$/m);
  if (versionMatch) {
    const currentVersion = versionMatch[2].trim().replace(/["']/g, "");
    const nextVersion = semver.inc(currentVersion, "patch");
    if (nextVersion) {
      updated = updated.replace(/^(version:\s*)(.+)$/m, `$1${nextVersion}`);
    }
  }

  // Set appVersion
  const appVersionPattern = /^(appVersion:\s*)(.+)$/m;
  if (appVersionPattern.test(updated)) {
    updated = updated.replace(appVersionPattern, `$1"${appVersion}"`);
  }

  return updated === content ? null : updated;
}

/**
 * Create a branch, commit file changes, and open a PR in the target repo.
 */
export async function createPromotionPR(
  octokit: Context["octokit"],
  target: { owner: string; repo: string },
  branchName: string,
  commitMessage: string,
  prTitle: string,
  prBody: string,
  fileUpdates: Array<{ path: string; content: string; sha: string }>,
): Promise<string | null> {
  // Get default branch
  const repoInfo = await octokit.rest.repos.get({
    owner: target.owner,
    repo: target.repo,
  });
  const defaultBranch = repoInfo.data.default_branch;

  // Get base SHA
  const baseBranchRef = await octokit.rest.git.getRef({
    owner: target.owner,
    repo: target.repo,
    ref: `heads/${defaultBranch}`,
  });
  const baseSha = baseBranchRef.data.object.sha;

  // Create branch
  try {
    await octokit.rest.git.createRef({
      owner: target.owner,
      repo: target.repo,
      ref: `refs/heads/${branchName}`,
      sha: baseSha,
    });
  } catch (err: unknown) {
    if (
      err instanceof Error &&
      "status" in err &&
      (err as { status: number }).status === 422
    ) {
      return null; // Branch already exists
    }
    throw err;
  }

  // Commit each file update
  for (const file of fileUpdates) {
    await octokit.rest.repos.createOrUpdateFileContents({
      owner: target.owner,
      repo: target.repo,
      path: file.path,
      message: commitMessage,
      content: Buffer.from(file.content).toString("base64"),
      sha: file.sha,
      branch: branchName,
    });
  }

  // Open PR
  const pr = await octokit.rest.pulls.create({
    owner: target.owner,
    repo: target.repo,
    title: prTitle,
    head: branchName,
    base: defaultBranch,
    body: prBody,
  });

  return pr.data.html_url;
}
