import { Context } from "probot";
import {
  fetchFileContent,
  replaceYamlValue,
  updateChartYaml,
  createPromotionPR,
} from "../lib/promote";

export async function handleReleaseCreated(
  context: Context<"release.created">,
) {
  const { release, repository } = context.payload;
  const owner = repository.owner.login;
  const repo = repository.name;
  const log = context.log;
  const version = release.tag_name;

  log.info(
    `Release ${version} created in ${owner}/${repo}. Checking promotion...`,
  );

  // Load promoter config
  const config = await context.config<PromoterConfig>("promoter.yaml");
  if (!config) {
    log.info("No .github/promoter.yaml found. Skipping promotion.");
    return;
  }

  const fileUpdates: Array<{ path: string; content: string; sha: string }> = [];

  // --- Helm: update onRelease valueFiles + Chart.yaml ---
  if (config.helm) {
    const onReleaseFiles = config.helm.valueFiles.filter((f) => f.onRelease);

    for (const valueFile of onReleaseFiles) {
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

      const updated = replaceYamlValue(file.content, valueFile.field, version);
      if (!updated) {
        log.info(
          `Key "${valueFile.field}" not found or already up-to-date in ${valueFile.path}. Skipping.`,
        );
        continue;
      }

      fileUpdates.push({
        path: valueFile.path,
        content: updated,
        sha: file.sha,
      });
    }

    // Patch Chart.yaml: bump version (patch) and set appVersion
    const chartFile = await fetchFileContent(
      context.octokit,
      config.owner,
      config.repo,
      config.helm.chartPath,
    );
    if (chartFile) {
      const updatedChart = updateChartYaml(chartFile.content, version);
      if (updatedChart) {
        fileUpdates.push({
          path: config.helm.chartPath,
          content: updatedChart,
          sha: chartFile.sha,
        });
      } else {
        log.info("Chart.yaml already up-to-date. Skipping.");
      }
    } else {
      log.info(
        `Could not fetch ${config.helm.chartPath} from target. Skipping Chart.yaml update.`,
      );
    }
  }

  // --- Argo: update manifests with the release version ---
  if (config.argo) {
    for (const manifest of config.argo.manifests) {
      const file = await fetchFileContent(
        context.octokit,
        config.owner,
        config.repo,
        manifest.path,
      );
      if (!file) {
        log.info(`Could not fetch ${manifest.path} from target. Skipping.`);
        continue;
      }

      const updated = replaceYamlValue(file.content, manifest.field, version);
      if (!updated) {
        log.info(
          `Key "${manifest.field}" not found or already up-to-date in ${manifest.path}. Skipping.`,
        );
        continue;
      }

      fileUpdates.push({
        path: manifest.path,
        content: updated,
        sha: file.sha,
      });
    }
  }

  if (fileUpdates.length === 0) {
    log.info("No files to update on release. Skipping PR creation.");
    return;
  }

  const branchName = `ci/release-${repo}-${version}`;
  const commitMessage = `ci: release ${repo} ${version}`;
  const prBody = `Automated release promotion from [${owner}/${repo} ${version}](https://${process.env.GHE_HOST || "github.com"}/${owner}/${repo}/releases/tag/${version}).\n\nUpdates chart and image references to \`${version}\`.`;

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
    log.info(`Created release promotion PR: ${prUrl}`);
  } else {
    log.info("Release promotion branch already exists. Skipping.");
  }
}
