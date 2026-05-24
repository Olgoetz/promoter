import nock from "nock";
import { Probot, ProbotOctokit } from "probot";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, beforeEach, afterEach, test, expect } from "vitest";
import myProbotApp from "../src/index.js";
import payload from "./fixtures/release.created.json";

const __dirname = path.dirname(fileURLToPath(import.meta.url));

const privateKey = fs.readFileSync(
  path.join(__dirname, "fixtures/mock-cert.pem"),
  "utf-8",
);

const promoterYaml = [
  'owner: "target-org"',
  'repo: "deployment-config"',
  "helm:",
  '  chartPath: "./Chart.yaml"',
  "  valueFiles:",
  '    - path: "./values-nonprod.yaml"',
  '      field: "image.tag"',
  "      onMerge: true",
  "      onRelease: true",
  '    - path: "./values-prod.yaml"',
  '      field: "image.tag"',
  "      onMerge: false",
  "      onRelease: true",
  "argo:",
  "  manifests:",
  '    - path: "./envs/prod/apps/myapp.yaml"',
  '      field: "targetRevision"',
].join("\n");

const chartYamlContent = [
  "apiVersion: v2",
  "name: my-app",
  "version: 0.3.5",
  'appVersion: "1.1.0"',
].join("\n");

const valuesNonprodContent = [
  "image:",
  "  repository: ghcr.io/olivergoetz/my-app",
  "  tag: sha-oldcommit",
].join("\n");

const valuesProdContent = [
  "image:",
  "  repository: ghcr.io/olivergoetz/my-app",
  "  tag: 1.1.0",
].join("\n");

const argoManifestContent = [
  "apiVersion: argoproj.io/v1alpha1",
  "kind: Application",
  "spec:",
  "  source:",
  "    targetRevision: 0.3.5",
  "    chart: my-app",
].join("\n");

describe("Release Created - onRelease promotion", () => {
  let probot: any;

  beforeEach(() => {
    nock.disableNetConnect();
    probot = new Probot({
      appId: 123,
      privateKey,
      Octokit: ProbotOctokit.defaults((instanceOptions: {}) => ({
        ...instanceOptions,
        retry: { enabled: false },
        throttle: { enabled: false },
      })),
    });
    probot.load(myProbotApp);
  });

  afterEach(() => {
    nock.cleanAll();
    nock.enableNetConnect();
  });

  test("promotes helm valueFiles, patches Chart.yaml, and updates argo manifest", async () => {
    const github = nock("https://api.github.com");

    github
      .post("/app/installations/12345678/access_tokens")
      .reply(200, { token: "test", permissions: { contents: "write" } });

    // context.config
    github
      .get(
        "/repos/olivergoetz/release-drafter/contents/.github%2Fpromoter.yaml",
      )
      .reply(200, promoterYaml);

    // Fetch target files
    github
      .get(
        "/repos/target-org/deployment-config/contents/.%2Fvalues-nonprod.yaml",
      )
      .reply(200, {
        type: "file",
        content: Buffer.from(valuesNonprodContent).toString("base64"),
        sha: "sha-nonprod",
      });
    github
      .get("/repos/target-org/deployment-config/contents/.%2Fvalues-prod.yaml")
      .reply(200, {
        type: "file",
        content: Buffer.from(valuesProdContent).toString("base64"),
        sha: "sha-prod",
      });
    github
      .get("/repos/target-org/deployment-config/contents/.%2FChart.yaml")
      .reply(200, {
        type: "file",
        content: Buffer.from(chartYamlContent).toString("base64"),
        sha: "sha-chart",
      });
    github
      .get(
        "/repos/target-org/deployment-config/contents/.%2Fenvs%2Fprod%2Fapps%2Fmyapp.yaml",
      )
      .reply(200, {
        type: "file",
        content: Buffer.from(argoManifestContent).toString("base64"),
        sha: "sha-argo",
      });

    // Create PR flow
    github
      .get("/repos/target-org/deployment-config")
      .reply(200, { default_branch: "main" });
    github
      .get("/repos/target-org/deployment-config/git/ref/heads%2Fmain")
      .reply(200, { object: { sha: "base-sha-123" } });
    github
      .post("/repos/target-org/deployment-config/git/refs", (body: any) => {
        expect(body.ref).toBe("refs/heads/ci/release-release-drafter-1.2.0");
        return true;
      })
      .reply(201);

    // File commits
    github
      .put(
        "/repos/target-org/deployment-config/contents/.%2Fvalues-nonprod.yaml",
        (body: any) => {
          const content = Buffer.from(body.content, "base64").toString("utf-8");
          expect(content).toContain("tag: 1.2.0");
          return true;
        },
      )
      .reply(200);
    github
      .put(
        "/repos/target-org/deployment-config/contents/.%2Fvalues-prod.yaml",
        (body: any) => {
          const content = Buffer.from(body.content, "base64").toString("utf-8");
          expect(content).toContain("tag: 1.2.0");
          return true;
        },
      )
      .reply(200);
    github
      .put(
        "/repos/target-org/deployment-config/contents/.%2FChart.yaml",
        (body: any) => {
          const content = Buffer.from(body.content, "base64").toString("utf-8");
          expect(content).toContain("version: 0.3.6");
          expect(content).toContain('appVersion: "1.2.0"');
          return true;
        },
      )
      .reply(200);
    github
      .put(
        "/repos/target-org/deployment-config/contents/.%2Fenvs%2Fprod%2Fapps%2Fmyapp.yaml",
        (body: any) => {
          const content = Buffer.from(body.content, "base64").toString("utf-8");
          expect(content).toContain("targetRevision: 1.2.0");
          return true;
        },
      )
      .reply(200);

    // Open PR
    github
      .post("/repos/target-org/deployment-config/pulls", (body: any) => {
        expect(body.title).toBe("ci: release release-drafter 1.2.0");
        expect(body.head).toBe("ci/release-release-drafter-1.2.0");
        expect(body.base).toBe("main");
        return true;
      })
      .reply(201, {
        html_url: "https://github.com/target-org/deployment-config/pull/1",
      });

    await probot.receive({ name: "release", payload });

    expect(github.pendingMocks()).toStrictEqual([]);
  });

  test("does nothing when no promoter.yaml exists", async () => {
    const github = nock("https://api.github.com");

    github
      .post("/app/installations/12345678/access_tokens")
      .reply(200, { token: "test", permissions: { contents: "write" } });
    github
      .get(
        "/repos/olivergoetz/release-drafter/contents/.github%2Fpromoter.yaml",
      )
      .reply(404, { message: "Not Found" });
    github
      .get("/repos/olivergoetz/.github/contents/.github%2Fpromoter.yaml")
      .reply(404, { message: "Not Found" });

    await probot.receive({ name: "release", payload });

    expect(github.pendingMocks()).toStrictEqual([]);
  });

  test("skips PR when argo manifest is already up-to-date (argo-only config)", async () => {
    const argoOnlyConfig = [
      'owner: "target-org"',
      'repo: "deployment-config"',
      "argo:",
      "  manifests:",
      '    - path: "./envs/prod/apps/myapp.yaml"',
      '      field: "targetRevision"',
    ].join("\n");

    // targetRevision already matches the release version
    const alreadyCurrentArgo = [
      "apiVersion: argoproj.io/v1alpha1",
      "kind: Application",
      "spec:",
      "  source:",
      "    targetRevision: 1.2.0",
      "    chart: my-app",
    ].join("\n");

    const github = nock("https://api.github.com");

    github
      .post("/app/installations/12345678/access_tokens")
      .reply(200, { token: "test", permissions: { contents: "write" } });
    github
      .get(
        "/repos/olivergoetz/release-drafter/contents/.github%2Fpromoter.yaml",
      )
      .reply(200, argoOnlyConfig);
    github
      .get(
        "/repos/target-org/deployment-config/contents/.%2Fenvs%2Fprod%2Fapps%2Fmyapp.yaml",
      )
      .reply(200, {
        type: "file",
        content: Buffer.from(alreadyCurrentArgo).toString("base64"),
        sha: "sha1",
      });

    await probot.receive({ name: "release", payload });

    expect(github.pendingMocks()).toStrictEqual([]);
  });
});
