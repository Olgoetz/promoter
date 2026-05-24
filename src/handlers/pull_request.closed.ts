import { Context } from "probot";
import {
  fetchFileContent,
  replaceYamlValue,
  createPromotionPR,
} from "../lib/promote";

export async function handlePullRequestClose(
  context: Context<"pull_request.closed">,
) {
  const { pull_request } = context.payload;
  const baseBranch = pull_request.base.ref;
  const log = context.log;

  log.info(
    `@${pull_request.user.login} merged PR #${pull_request.number} into ${baseBranch}. Checking if it should be released...`,
  );

  // Exit if the PR was not merged
  if (!pull_request.merged) {
    log.info("PR was not merged. Exiting...");
    return;
  }

  // Only run on main/master branch
  if (baseBranch !== "main" && baseBranch !== "master") {
    log.info("PR was not made to either main or master. Exiting...");
    return;
  }

  // --- Release creation (VERSION file) ---
  await handleReleasCreation(context);

  // --- Promotion (onMerge) ---
  await handleOnMergePromotion(context);
}

/**
 * If the VERSION file exists and no release for that version exists yet,
 * create a new GitHub release.
 */
async function handleReleasCreation(context: Context<"pull_request.closed">) {
  const { pull_request, repository } = context.payload;
  const owner = repository.owner.login;
  const repo = repository.name;
  const baseBranch = pull_request.base.ref;
  const log = context.log;

  const versionResult = await fetchFileContent(
    context.octokit,
    owner,
    repo,
    "VERSION",
    pull_request.head.sha,
  );

  if (!versionResult) {
    log.info("No VERSION file found. Skipping release creation.");
    return;
  }

  const version = versionResult.content.trim();
  if (!version) {
    log.info("VERSION file is empty. Skipping release creation.");
    return;
  }

  // Check if release already exists
  try {
    await context.octokit.rest.repos.getReleaseByTag({
      owner,
      repo,
      tag: version,
    });
    log.info(`Release ${version} already exists. Skipping.`);
    return;
  } catch (err: unknown) {
    if (
      err instanceof Error &&
      "status" in err &&
      (err as { status: number }).status !== 404
    )
      throw err;
  }

  log.info(`Creating release for ${repo} at version ${version}...`);

  await context.octokit.rest.repos.createRelease({
    owner,
    repo,
    tag_name: version,
    name: `v${version}`,
    target_commitish: baseBranch,
    draft: false,
    prerelease: false,
    generate_release_notes: true,
  });

  await context.octokit.rest.issues.createComment({
    owner,
    repo,
    issue_number: pull_request.number,
    body: `🎉 I've created a release for this PR at **${version}**.\n\nhttps://${process.env.GHE_HOST || "github.com"}/${owner}/${repo}/releases/tag/${version}`,
  });
}

/**
 * Read the promoter config, find the image tag from the PR comment,
 * and open a PR in the target repo updating onMerge files.
 */
async function handleOnMergePromotion(context: Context<"pull_request.closed">) {
  const { pull_request, repository } = context.payload;
  const owner = repository.owner.login;
  const repo = repository.name;
  const log = context.log;

  // Load promoter config
  const config = await context.config<PromoterConfig>("promoter.yaml");
  if (!config) {
    log.info("No .github/promoter.yaml found. Skipping promotion.");
    return;
  }

  // Only helm valueFiles support onMerge
  if (!config.helm) {
    log.info("No helm config found. Skipping onMerge promotion.");
    return;
  }

  const onMergeFiles = config.helm.valueFiles.filter((f) => f.onMerge);
  if (onMergeFiles.length === 0) {
    log.info("No valueFiles with onMerge: true. Skipping.");
    return;
  }

  // Find the image tag from the PR body or comments
  const imageTag = await extractImageTagFromPR(context);
  if (!imageTag) {
    log.info("No image tag found in PR comments. Skipping onMerge promotion.");
    return;
  }

  log.info(`Promoting image tag "${imageTag}" to target repo (onMerge)...`);

  // Prepare file updates
  const fileUpdates: Array<{ path: string; content: string; sha: string }> = [];

  for (const valueFile of onMergeFiles) {
    const file = await fetchFileContent(
      context.octokit,
      config.owner,
      config.repo,
      valueFile.path,
    );
    if (!file) {
      log.info(`Could not fetch ${valueFile.path} from target. Skipping.`);
      continue;
    }

    const updated = replaceYamlValue(file.content, valueFile.field, imageTag);
    if (!updated) {
      log.info(
        `Key "${valueFile.field}" not found or already up-to-date in ${valueFile.path}. Skipping.`,
      );
      continue;
    }

    fileUpdates.push({ path: valueFile.path, content: updated, sha: file.sha });
  }

  if (fileUpdates.length === 0) {
    log.info("No files to update. Skipping PR creation.");
    return;
  }

  const branchName = `ci/promote-${repo}-${imageTag}`;
  const commitMessage = `ci: promote ${repo} to ${imageTag}`;
  const prBody = `Automated promotion from [${owner}/${repo}#${pull_request.number}](https://${process.env.GHE_HOST || "github.com"}/${owner}/${repo}/pull/${pull_request.number}).\n\nUpdates image tag to \`${imageTag}\`.`;

  const prUrl = await createPromotionPR(
    context.octokit,
    { owner: config.owner, repo: config.repo },
    branchName,
    commitMessage,
    commitMessage,
    prBody,
    fileUpdates,
  );

  if (prUrl) {
    log.info(`Created promotion PR: ${prUrl}`);
    await context.octokit.rest.issues.createComment({
      owner,
      repo,
      issue_number: pull_request.number,
      body: `📦 Promotion PR opened in **${config.owner}/${config.repo}**: ${prUrl}`,
    });
  } else {
    log.info("Promotion branch already exists. Skipping.");
  }
}

/**
 * Scan PR comments for the latest "Image (PR)" line and extract the tag.
 */
async function extractImageTagFromPR(
  context: Context<"pull_request.closed">,
): Promise<string | null> {
  const { pull_request, repository } = context.payload;
  const owner = repository.owner.login;
  const repo = repository.name;

  const comments = await context.octokit.rest.issues.listComments({
    owner,
    repo,
    issue_number: pull_request.number,
    per_page: 100,
  });

  // Scan in reverse to get the latest image comment
  for (let i = comments.data.length - 1; i >= 0; i--) {
    const body = comments.data[i].body ?? "";
    const match = body.match(/Image \(PR\)\s*[:\-|]?\s*(\S+)/i);
    if (match) {
      const fullImage = match[1];
      const tagMatch = fullImage.match(/:([^:]+)$/);
      return tagMatch ? tagMatch[1] : null;
    }
  }

  return null;
}
