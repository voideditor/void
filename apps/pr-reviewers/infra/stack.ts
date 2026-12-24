import path from "node:path";
import { Aws, CfnOutput, Duration, RemovalPolicy, SecretValue, Stack, type StackProps } from "aws-cdk-lib";
import { Alarm, ComparisonOperator, TreatMissingData } from "aws-cdk-lib/aws-cloudwatch";
import { SnsAction } from "aws-cdk-lib/aws-cloudwatch-actions";
import { PolicyStatement } from "aws-cdk-lib/aws-iam";
import { Architecture, FunctionUrlAuthType, Runtime } from "aws-cdk-lib/aws-lambda";
import { SqsEventSource } from "aws-cdk-lib/aws-lambda-event-sources";
import { NodejsFunction, type NodejsFunctionProps } from "aws-cdk-lib/aws-lambda-nodejs";
import { LogGroup, RetentionDays } from "aws-cdk-lib/aws-logs";
import { Secret } from "aws-cdk-lib/aws-secretsmanager";
import { Topic } from "aws-cdk-lib/aws-sns";
import { EmailSubscription } from "aws-cdk-lib/aws-sns-subscriptions";
import { Queue, QueueEncryption } from "aws-cdk-lib/aws-sqs";
import type { Construct } from "constructs";

/**
 * Claude on Bedrock, by default: Claude Sonnet 5.5's global cross-region inference profile. Check it's offered where the stack
 * goes, before deploying (`aws bedrock list-inference-profiles`, or `aws bedrock list-foundation-models --by-provider anthropic`
 * for the model's own id), and give another with `cdk deploy -c modelId=…`.
 */
export const DEFAULT_MODEL_ID = "global.anthropic.claude-sonnet-5-5";

/** The secrets' names, as they're deployed, which the README and scripts/create-github-app.ts use too. */
const GITHUB_APP_SECRET = "void-bots/github-app";
const SUPABASE_SECRET = "void-bots/supabase";

/** How long the worker may take on a run; the queue hides a message it's taken for 6 times as long, as Lambda advises. */
const WORKER_TIMEOUT = Duration.minutes(10);

const PACKAGE = path.join(__dirname, "..");

/**
 * The PR reviewers' runner: the void-swarm GitHub App's webhook (a function URL), the queue of runs, and the worker that reviews each
 * with Claude on Bedrock; the secrets they read; and an alarm when a run's message ends in the dead-letter queue. Context:
 * modelId (DEFAULT_MODEL_ID), workerConcurrency (10: how many reviews at once; 0 for no reserved concurrency), alarmEmail (to
 * be emailed the alarm).
 */
export class PrReviewersStack extends Stack {
  constructor(scope: Construct, id: string, props?: StackProps) {
    super(scope, id, props);
    const modelId: string = this.node.tryGetContext("modelId") ?? DEFAULT_MODEL_ID;
    const concurrency = Number(this.node.tryGetContext("workerConcurrency") ?? 10);
    const alarmEmail: string | undefined = this.node.tryGetContext("alarmEmail");

    // Made with empty values, set once the stack's up (README): a deploy after that leaves them as they are, as long as these
    // placeholders don't change.
    const gitHubApp = new Secret(this, "GitHubApp", {
      secretName: GITHUB_APP_SECRET,
      description: "The void-swarm GitHub App: its id (appId), private key (privateKey, PEM) and webhook secret (webhookSecret).",
      secretObjectValue: { appId: SecretValue.unsafePlainText(""), privateKey: SecretValue.unsafePlainText(""), webhookSecret: SecretValue.unsafePlainText("") },
    });
    const supabase = new Secret(this, "Supabase", {
      secretName: SUPABASE_SECRET,
      description: "Void's Supabase project: its URL (url) and service role key (serviceRoleKey, or a secret key, sb_secret_…).",
      secretObjectValue: { url: SecretValue.unsafePlainText(""), serviceRoleKey: SecretValue.unsafePlainText("") },
    });

    const deadRuns = new Queue(this, "DeadRuns", { retentionPeriod: Duration.days(14), encryption: QueueEncryption.SQS_MANAGED, enforceSSL: true });
    const runs = new Queue(this, "Runs", {
      visibilityTimeout: Duration.seconds(WORKER_TIMEOUT.toSeconds() * 6),
      deadLetterQueue: { queue: deadRuns, maxReceiveCount: 3 },
      encryption: QueueEncryption.SQS_MANAGED,
      enforceSSL: true,
    });

    // Bundled here with esbuild (no Docker), the AWS SDK too, so the functions run the versions they were tested with. esbuild
    // runs from this package, where it's installed: the workspace's lock file is at the repo's root, outside it, so the
    // package's manifest stands in for it (nothing's installed from it: the bundle has everything).
    const bundled = (name: string): NodejsFunctionProps => ({
      entry: path.join(PACKAGE, "src", `${name}.ts`),
      handler: "handler",
      runtime: Runtime.NODEJS_22_X,
      architecture: Architecture.ARM_64,
      projectRoot: PACKAGE,
      depsLockFilePath: path.join(PACKAGE, "package.json"),
      bundling: { minify: true, sourceMap: true, sourcesContent: false, target: "node22", bundleAwsSDK: true },
      logGroup: new LogGroup(this, `${name[0].toUpperCase()}${name.slice(1)}Logs`, { retention: RetentionDays.ONE_MONTH, removalPolicy: RemovalPolicy.DESTROY }),
    });
    const secrets = { GITHUB_APP_SECRET: gitHubApp.secretArn, SUPABASE_SECRET: supabase.secretArn, QUEUE_URL: runs.queueUrl, NODE_OPTIONS: "--enable-source-maps" };

    const webhook = new NodejsFunction(this, "Webhook", {
      ...bundled("webhook"),
      description: "The void-swarm GitHub App's webhook: queues a run of each of a project's PR reviewers on its pull requests.",
      memorySize: 512,
      timeout: Duration.seconds(15),
      environment: secrets,
    });
    // Open to anyone: it checks GitHub's signature itself.
    const webhookUrl = webhook.addFunctionUrl({ authType: FunctionUrlAuthType.NONE });
    gitHubApp.grantRead(webhook);
    supabase.grantRead(webhook);
    runs.grantSendMessages(webhook);

    const worker = new NodejsFunction(this, "Worker", {
      ...bundled("worker"),
      description: "Reviews a pull request with a PR reviewer, with Claude on Bedrock, and answers on GitHub.",
      memorySize: 1024,
      timeout: WORKER_TIMEOUT,
      reservedConcurrentExecutions: concurrency > 0 ? concurrency : undefined,
      environment: { ...secrets, MODEL_ID: modelId, BEDROCK_REGION: this.node.tryGetContext("bedrockRegion") ?? Aws.REGION },
    });
    worker.addEventSource(new SqsEventSource(runs, { batchSize: 1, reportBatchItemFailures: true, maxConcurrency: concurrency >= 2 ? concurrency : undefined }));
    gitHubApp.grantRead(worker);
    supabase.grantRead(worker);
    // Claude, on Anthropic's models and their inference profiles: a global profile's requests reach the model with no region.
    // Converse only (src/bedrock.ts), which is InvokeModel's: the worker never streams.
    worker.addToRolePolicy(
      new PolicyStatement({
        actions: ["bedrock:InvokeModel"],
        resources: [
          `arn:${Aws.PARTITION}:bedrock:*::foundation-model/anthropic.*`,
          `arn:${Aws.PARTITION}:bedrock:::foundation-model/anthropic.*`,
          `arn:${Aws.PARTITION}:bedrock:*:${Aws.ACCOUNT_ID}:inference-profile/*anthropic.*`,
        ],
      }),
    );

    const alarm = new Alarm(this, "DeadRunsAlarm", {
      alarmDescription: "A PR reviewer’s run’s message failed every try and is in the dead-letter queue: see the worker’s log.",
      metric: deadRuns.metricApproximateNumberOfMessagesVisible({ period: Duration.minutes(5), statistic: "Maximum" }),
      threshold: 1,
      evaluationPeriods: 1,
      comparisonOperator: ComparisonOperator.GREATER_THAN_OR_EQUAL_TO_THRESHOLD,
      treatMissingData: TreatMissingData.NOT_BREACHING,
    });
    if (alarmEmail) {
      const topic = new Topic(this, "Alarms");
      topic.addSubscription(new EmailSubscription(alarmEmail));
      alarm.addAlarmAction(new SnsAction(topic));
    }

    new CfnOutput(this, "WebhookUrl", { value: webhookUrl.url, description: "The GitHub App's webhook URL." });
    new CfnOutput(this, "GitHubAppSecretName", { value: GITHUB_APP_SECRET, description: "Set appId, privateKey and webhookSecret here." });
    new CfnOutput(this, "SupabaseSecretName", { value: SUPABASE_SECRET, description: "Set url and serviceRoleKey here." });
    new CfnOutput(this, "ModelId", { value: modelId });
  }
}
