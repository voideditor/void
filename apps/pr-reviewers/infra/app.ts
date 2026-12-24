import { App } from "aws-cdk-lib";
import { PrReviewersStack } from "./stack";

// No account or region in the stack: it deploys to the AWS CLI's (its profile's), and synthesizes without credentials.
const app = new App();
// Named VoidBots, as it's deployed: under another name it would be another stack, with secrets and a webhook URL of its own.
new PrReviewersStack(app, "VoidBots", { description: "Void's PR reviewers: the void-swarm GitHub App's webhook, and the worker that reviews pull requests with Claude on Bedrock." });
