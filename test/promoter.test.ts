import nock from "nock";
import { Probot, ProbotOctokit } from "probot";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, beforeEach, afterEach, test, expect } from "vitest";
import myProbotApp from "../src/index.js";
import payload from "./fixtures/pull_request.closed.json";

const __dirname = path.dirname(fileURLToPath(import.meta.url));

const privateKey = fs.readFileSync(
  path.join(__dirname, "fixtures/mock-cert.pem"),
  "utf-8",
);

describe("Release Drafter - pull_request.closed", () => {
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

  test("creates a release when VERSION file exists", async () => {
    const mock = nock("https://api.github.com")
      .post("/app/installations/12345678/access_tokens")
      .reply(200, { token: "test", permissions: { contents: "write" } })
      // Mock getContent for VERSION file
      .get(
        "/repos/olivergoetz/release-drafter/contents/VERSION?ref=deadbeef1234567890abcdef1234567890abcdef",
      )
      .reply(200, {
        type: "file",
        name: "VERSION",
        path: "VERSION",
        content: Buffer.from("1.2.0").toString("base64"),
        encoding: "base64",
        sha: "abc123",
      })
      // Mock getReleaseByTag (404 = doesn't exist yet)
      .get("/repos/olivergoetz/release-drafter/releases/tags/1.2.0")
      .reply(404, { message: "Not Found" })
      // Mock createRelease
      .post("/repos/olivergoetz/release-drafter/releases", (body: any) => {
        expect(body.tag_name).toBe("1.2.0");
        expect(body.name).toBe("v1.2.0");
        expect(body.target_commitish).toBe("main");
        expect(body.draft).toBe(false);
        expect(body.generate_release_notes).toBe(true);
        return true;
      })
      .reply(201)
      // Mock the PR comment
      .post(
        "/repos/olivergoetz/release-drafter/issues/42/comments",
        (body: any) => {
          expect(body.body).toContain("1.2.0");
          return true;
        },
      )
      .reply(201)
      // Mock context.config (fetches .github/promoter.yaml) — return null (no config)
      .get(
        "/repos/olivergoetz/release-drafter/contents/.github%2Fpromoter.yaml",
      )
      .reply(404, { message: "Not Found" })
      // Mock org-level .github repo config lookup
      .get("/repos/olivergoetz/.github/contents/.github%2Fpromoter.yaml")
      .reply(404, { message: "Not Found" });

    await probot.receive({
      name: "pull_request",
      payload,
    });

    expect(mock.pendingMocks()).toStrictEqual([]);
  });

  test("does nothing when PR is not merged", async () => {
    const unmergedPayload = {
      ...payload,
      pull_request: { ...payload.pull_request, merged: false },
    };

    await probot.receive({
      name: "pull_request",
      payload: unmergedPayload,
    });
  });

  test("does nothing when PR targets a non-main branch", async () => {
    const featureBranchPayload = {
      ...payload,
      pull_request: {
        ...payload.pull_request,
        base: { ...payload.pull_request.base, ref: "develop" },
      },
    };

    await probot.receive({
      name: "pull_request",
      payload: featureBranchPayload,
    });
  });

  test("does nothing when VERSION file is not found", async () => {
    const mock = nock("https://api.github.com")
      .post("/app/installations/12345678/access_tokens")
      .reply(200, { token: "test", permissions: { contents: "write" } })
      // VERSION file not found
      .get(
        "/repos/olivergoetz/release-drafter/contents/VERSION?ref=deadbeef1234567890abcdef1234567890abcdef",
      )
      .reply(404, { message: "Not Found" })
      // promoter.yaml not found either
      .get(
        "/repos/olivergoetz/release-drafter/contents/.github%2Fpromoter.yaml",
      )
      .reply(404, { message: "Not Found" })
      // Mock org-level .github repo config lookup
      .get("/repos/olivergoetz/.github/contents/.github%2Fpromoter.yaml")
      .reply(404, { message: "Not Found" });

    await probot.receive({ name: "pull_request", payload });

    expect(mock.pendingMocks()).toStrictEqual([]);
  });
});
