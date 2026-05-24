import { Probot } from "probot";
import { handlePullRequestClose } from "./handlers/pull_request.closed";
import { handleReleaseCreated } from "./handlers/release.created";

export default (app: Probot) => {
  app.log.info("Promoter is running! Listening to events...");

  app.on("pull_request.closed", async (context) => {
    await handlePullRequestClose(context);
  });

  app.on("release.created", async (context) => {
    await handleReleaseCreated(context);
  });
};
