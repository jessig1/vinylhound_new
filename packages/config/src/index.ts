import { z } from "zod";

const BooleanStringSchema = z
  .enum(["true", "false"])
  .transform((value) => value === "true");

const NodeEnvironmentSchema = z
  .enum(["development", "test", "production"])
  .default("development");

const OptionalNonEmptyStringSchema = z.preprocess(
  (value) =>
    typeof value === "string" && value.trim() === "" ? undefined : value,
  z.string().min(1).optional(),
);

// `.env.example` lists optional URLs as empty assignments (`KEY=`), and a
// copied `.env` passes them through as "". Treat that as unset, exactly like
// OptionalNonEmptyStringSchema, rather than as an invalid URL.
const OptionalUrlSchema = z.preprocess(
  (value) =>
    typeof value === "string" && value.trim() === "" ? undefined : value,
  z.url().optional(),
);

const InfrastructureConfigShape = {
  APP_URL: z.url(),
  DATABASE_URL: z.string().min(1),
  DATABASE_MAX_CONNECTIONS: z.coerce.number().int().min(1).max(50).default(5),
  DATABASE_CONNECT_TIMEOUT_MS: z.coerce
    .number()
    .int()
    .min(1_000)
    .max(120_000)
    .default(30_000),
  DATABASE_SSL_MODE: z
    .enum(["disable", "require", "verify-full"])
    .default("disable"),
  DATABASE_SSL_CA_BASE64: OptionalNonEmptyStringSchema,
  // P4.2 Task 7 (ADR-0030): the least-privilege `scan`/`core` role
  // credentials every repository call site connects with; DATABASE_URL above
  // stays the unrestricted master credential migrations and role bootstrap
  // use (see @vinylhound/database's `roles.ts`), never a request path.
  SCAN_DATABASE_URL: z.string().min(1),
  CORE_DATABASE_URL: z.string().min(1),
  S3_ENDPOINT: OptionalUrlSchema,
  S3_REGION: z.string().min(1),
  S3_BUCKET: z.string().min(1),
  S3_ACCESS_KEY_ID: OptionalNonEmptyStringSchema,
  S3_SECRET_ACCESS_KEY: OptionalNonEmptyStringSchema,
  S3_FORCE_PATH_STYLE: BooleanStringSchema.default(false),
  DEPLOYMENT_VERSION: z.string().min(1).default("development"),
};

function validateInfrastructureConfig(
  value: {
    NODE_ENV?: "development" | "test" | "production";
    DATABASE_SSL_MODE: "disable" | "require" | "verify-full";
    DATABASE_SSL_CA_BASE64?: string;
    SCAN_DATABASE_URL: string;
    CORE_DATABASE_URL: string;
    S3_ACCESS_KEY_ID?: string;
    S3_SECRET_ACCESS_KEY?: string;
  },
  ctx: z.RefinementCtx,
) {
  if (Boolean(value.S3_ACCESS_KEY_ID) !== Boolean(value.S3_SECRET_ACCESS_KEY)) {
    ctx.addIssue({
      code: "custom",
      path: ["S3_ACCESS_KEY_ID"],
      message: "S3 access key ID and secret must be provided together.",
    });
  }
  if (
    value.DATABASE_SSL_MODE === "verify-full" &&
    !value.DATABASE_SSL_CA_BASE64
  ) {
    ctx.addIssue({
      code: "custom",
      path: ["DATABASE_SSL_CA_BASE64"],
      message: "A CA certificate is required for verify-full database TLS.",
    });
  }
  // P4.2 Task 7 (ADR-0030): a mis-copied secret that points both roles at the
  // same credential would silently re-merge the scan/core privilege boundary
  // this task exists to create. Development is exempt: local Postgres often
  // starts with a single superuser before `npm run db:migrate` has created
  // the two least-privilege roles at all.
  if (
    value.NODE_ENV === "production" &&
    value.SCAN_DATABASE_URL === value.CORE_DATABASE_URL
  ) {
    ctx.addIssue({
      code: "custom",
      path: ["CORE_DATABASE_URL"],
      message:
        "SCAN_DATABASE_URL and CORE_DATABASE_URL must be different roles in production.",
    });
  }
}

const AuthModeSchema = z
  .enum(["development", "production"])
  .default("development");

const OperationsConfigShape = {
  // These limits are enforced before a scan job enters the durable outbox.
  // Keep the defaults generous enough for local batch testing; production
  // deployments should set values appropriate to their OpenAI project budget.
  USER_DAILY_ANALYSIS_LIMIT: z.coerce
    .number()
    .int()
    .min(1)
    .max(10_000)
    .default(100),
  USER_ACTIVE_SCAN_LIMIT: z.coerce.number().int().min(1).max(100).default(20),
  USER_MONTHLY_SPEND_LIMIT_USD: z.coerce
    .number()
    .positive()
    .max(10_000)
    .default(20),
  SCAN_COST_RESERVATION_USD: z.coerce
    .number()
    .positive()
    .max(100)
    .default(0.25),
};

export const DevelopmentWebConfigSchema = z
  .object({
    NODE_ENV: NodeEnvironmentSchema,
    ...InfrastructureConfigShape,
    AUTH_MODE: AuthModeSchema,
    NEXT_PUBLIC_AUTH_MODE: AuthModeSchema,
    DEVELOPMENT_USER_ID: z
      .string()
      .uuid()
      .default("00000000-0000-4000-8000-000000000001"),
    // Opt-in only, default false, and never consulted outside
    // AUTH_MODE=development (production always resolves identity through
    // Clerk). Lets a local load-test script address many distinct synthetic
    // users over HTTP instead of every request resolving to the same fixed
    // DEVELOPMENT_USER_ID. See scripts/benchmark/README.md.
    DEVELOPMENT_BENCH_USER_HEADER_ENABLED: BooleanStringSchema.default(false),
    // ADR-0035: user IDs (comma-separated) allowed to see cross-user scan
    // accuracy aggregates (counts only). Empty, the default, means nobody.
    SCAN_STATS_OPERATOR_USER_IDS: z.preprocess(
      (value) =>
        typeof value === "string"
          ? value
              .split(",")
              .map((id) => id.trim())
              .filter(Boolean)
          : (value ?? []),
      z.array(z.uuid()).max(50),
    ),
    CLERK_SECRET_KEY: OptionalNonEmptyStringSchema,
    NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY: OptionalNonEmptyStringSchema,
    // Discovery (Spotify) is optional: unset credentials disable /discover
    // rather than failing boot, so tests and CI run without them exactly as
    // they do without an OpenAI key. Server-side only — never a NEXT_PUBLIC_.
    SPOTIFY_CLIENT_ID: OptionalNonEmptyStringSchema,
    SPOTIFY_CLIENT_SECRET: OptionalNonEmptyStringSchema,
    // Both unset (the default): apps/web constructs the MusicBrainz/Spotify
    // adapters in process, exactly as before ADR-0025. Both set: apps/web
    // instead calls the standalone apps/discovery service over HTTP, signing
    // each request with the shared secret (see @vinylhound/service-auth).
    // ADR-0025 scopes this to staging/production; development leaves both
    // empty on purpose.
    DISCOVERY_SERVICE_URL: OptionalUrlSchema,
    DISCOVERY_SERVICE_SHARED_SECRET: OptionalNonEmptyStringSchema,
    ...OperationsConfigShape,
  })
  .superRefine((value, ctx) => {
    validateInfrastructureConfig(value, ctx);
    if (
      Boolean(value.SPOTIFY_CLIENT_ID) !== Boolean(value.SPOTIFY_CLIENT_SECRET)
    ) {
      ctx.addIssue({
        code: "custom",
        path: ["SPOTIFY_CLIENT_ID"],
        message: "Spotify client ID and secret must be provided together.",
      });
    }
    if (
      Boolean(value.DISCOVERY_SERVICE_URL) !==
      Boolean(value.DISCOVERY_SERVICE_SHARED_SECRET)
    ) {
      ctx.addIssue({
        code: "custom",
        path: ["DISCOVERY_SERVICE_URL"],
        message:
          "DISCOVERY_SERVICE_URL and DISCOVERY_SERVICE_SHARED_SECRET must be provided together.",
      });
    }
    if (
      value.DISCOVERY_SERVICE_SHARED_SECRET &&
      value.DISCOVERY_SERVICE_SHARED_SECRET.length < 32
    ) {
      ctx.addIssue({
        code: "custom",
        path: ["DISCOVERY_SERVICE_SHARED_SECRET"],
        message:
          "DISCOVERY_SERVICE_SHARED_SECRET must be at least 32 characters.",
      });
    }
    if (value.AUTH_MODE !== value.NEXT_PUBLIC_AUTH_MODE) {
      ctx.addIssue({
        code: "custom",
        path: ["NEXT_PUBLIC_AUTH_MODE"],
        message: "NEXT_PUBLIC_AUTH_MODE must match AUTH_MODE.",
      });
    }
    if (value.AUTH_MODE !== "production") return;
    if (!value.CLERK_SECRET_KEY) {
      ctx.addIssue({
        code: "custom",
        path: ["CLERK_SECRET_KEY"],
        message: "CLERK_SECRET_KEY is required when AUTH_MODE is production.",
      });
    }
    if (!value.NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY) {
      ctx.addIssue({
        code: "custom",
        path: ["NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY"],
        message:
          "NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY is required when AUTH_MODE is production.",
      });
    }
  });

export const ServerConfigSchema = z
  .object({
    NODE_ENV: NodeEnvironmentSchema,
    ...InfrastructureConfigShape,
    OPENAI_API_KEY: z.string().min(1),
    OPENAI_VISION_MODEL: z.string().min(1).default("gpt-5.6-sol"),
    OPENAI_IMAGE_DETAIL: z.enum(["low", "high", "auto"]).default("high"),
    OPENAI_TIMEOUT_MS: z.coerce
      .number()
      .int()
      .min(1_000)
      .max(600_000)
      .default(120_000),
  })
  .superRefine(validateInfrastructureConfig);

export const QueueWorkerConfigSchema = z
  .object({
    NODE_ENV: NodeEnvironmentSchema,
    DATABASE_URL: z.string().min(1),
    DATABASE_MAX_CONNECTIONS: z.coerce.number().int().min(1).max(50).default(5),
    DATABASE_CONNECT_TIMEOUT_MS: z.coerce
      .number()
      .int()
      .min(1_000)
      .max(120_000)
      .default(30_000),
    DATABASE_SSL_MODE: z
      .enum(["disable", "require", "verify-full"])
      .default("disable"),
    DATABASE_SSL_CA_BASE64: OptionalNonEmptyStringSchema,
    // P4.2 Task 7 (ADR-0030): see the identical fields on
    // InfrastructureConfigShape above -- duplicated here because
    // QueueWorkerConfigSchema does not spread that shape.
    SCAN_DATABASE_URL: z.string().min(1),
    CORE_DATABASE_URL: z.string().min(1),
    QUEUE_DRIVER: z.enum(["bullmq", "sqs"]).default("bullmq"),
    REDIS_URL: OptionalNonEmptyStringSchema,
    SQS_QUEUE_URL: OptionalUrlSchema,
    SQS_DEAD_LETTER_QUEUE_URL: OptionalUrlSchema,
    // P4.2 Task 3 (ADR-0028): the two confirmation-pipeline queue hops,
    // parallel to SQS_QUEUE_URL above.
    SQS_CONFIRMATION_PROCESSING_QUEUE_URL: OptionalUrlSchema,
    SQS_CONFIRMATION_PROCESSING_DEAD_LETTER_QUEUE_URL: OptionalUrlSchema,
    SQS_CONFIRMATION_COMPLETION_QUEUE_URL: OptionalUrlSchema,
    SQS_CONFIRMATION_COMPLETION_DEAD_LETTER_QUEUE_URL: OptionalUrlSchema,
    SQS_MAX_RECEIVE_COUNT: z.coerce.number().int().min(1).max(20).default(5),
    SQS_VISIBILITY_TIMEOUT_SECONDS: z.coerce
      .number()
      .int()
      .min(30)
      .max(900)
      .default(180),
    S3_ENDPOINT: OptionalUrlSchema,
    S3_REGION: z.string().min(1),
    S3_BUCKET: z.string().min(1),
    S3_ACCESS_KEY_ID: OptionalNonEmptyStringSchema,
    S3_SECRET_ACCESS_KEY: OptionalNonEmptyStringSchema,
    S3_FORCE_PATH_STYLE: BooleanStringSchema.default(false),
    DEPLOYMENT_VERSION: z.string().min(1).default("development"),
    OPENAI_API_KEY: OptionalNonEmptyStringSchema,
    OPENAI_VISION_MODEL: z.string().min(1).default("gpt-5.6-sol"),
    OPENAI_IMAGE_DETAIL: z.enum(["low", "high", "auto"]).default("high"),
    OPENAI_TIMEOUT_MS: z.coerce
      .number()
      .int()
      .min(1_000)
      .max(600_000)
      .default(120_000),
    SCAN_QUEUE_NAME: z.string().min(1).default("vinylhound-scans"),
    // P4.2 Task 3 (ADR-0028): the two confirmation-pipeline queue names,
    // parallel to SCAN_QUEUE_NAME above.
    CONFIRMATION_PROCESSING_QUEUE_NAME: z
      .string()
      .min(1)
      .default("vinylhound-confirmation-processing"),
    CONFIRMATION_COMPLETION_QUEUE_NAME: z
      .string()
      .min(1)
      .default("vinylhound-confirmation-completions"),
    OUTBOX_POLL_INTERVAL_MS: z.coerce.number().int().min(100).default(1_000),
    // P4.2 Task 5 (ADR-0028): the two confirmation-pipeline dispatch loops
    // (`scan.confirmed.v1` out of `outbox_messages`, hop 1 -> 2; and
    // `confirmation_receipts` -> `confirmation.completed.v1`, hop 2 -> 3) no
    // longer share OUTBOX_POLL_INTERVAL_MS -- that knob now governs the
    // scan-analysis dispatch loop only. A faster, dedicated default keeps the
    // confirmation-to-library latency target low independent of analysis
    // dispatch cadence.
    CONFIRMATION_DISPATCH_POLL_INTERVAL_MS: z.coerce
      .number()
      .int()
      .min(50)
      .max(60_000)
      .default(200),
    ANALYSIS_CONCURRENCY: z.coerce.number().int().min(1).max(10).default(1),
    // A scan left awaiting_upload with no activity (neither the scan nor
    // any of its images created) for this long is abandoned: canceled, and
    // its orphaned image objects best-effort deleted from storage. Keeps
    // an interrupted capture session from permanently holding a batch slot
    // or leaking storage.
    ABANDONED_UPLOAD_TTL_HOURS: z.coerce
      .number()
      .int()
      .min(1)
      .max(720)
      .default(24),
    ABANDONED_UPLOAD_CLEANUP_INTERVAL_MS: z.coerce
      .number()
      .int()
      .min(60_000)
      .max(86_400_000)
      .default(1_800_000),
    ABANDONED_UPLOAD_CLEANUP_BATCH_SIZE: z.coerce
      .number()
      .int()
      .min(1)
      .max(500)
      .default(50),
    // P4.2 Task 4 (ADR-0028 amendment): a confirmation left `pending` this
    // long (a BullMQ job that exhausted its attempts, an SQS message that
    // dead-lettered, a slow deploy window) is re-driven by
    // `reconcileScanConfirmation` directly, off durably stored data -- a
    // UX-driven default, not the formal latency target Task 5 owns.
    CONFIRMATION_RECONCILIATION_POLL_INTERVAL_MS: z.coerce
      .number()
      .int()
      .min(1_000)
      .max(86_400_000)
      .default(60_000),
    CONFIRMATION_RECONCILIATION_STALE_AFTER_MS: z.coerce
      .number()
      .int()
      .min(10_000)
      .max(86_400_000)
      .default(300_000),
    CONFIRMATION_RECONCILIATION_BATCH_SIZE: z.coerce
      .number()
      .int()
      .min(1)
      .max(500)
      .default(50),
    // A scan left `queued`/`processing` this long with no status change is
    // reaped: marked `failed` so it stops holding an active-scan quota slot
    // (`computeQuotaHeadroom`) and the user sees a retryable result instead
    // of silent limbo. Unlike ABANDONED_UPLOAD_TTL_HOURS (which only ever
    // sees scans nothing has touched yet), a job here was already
    // dispatched, so this threshold should clear the worker's own retry
    // backoff (`attempts: 5` with exponential backoff, plus SQS visibility
    // timeout/redrive) before treating the scan as stuck.
    STALE_SCAN_REAP_TTL_MINUTES: z.coerce
      .number()
      .int()
      .min(5)
      .max(10_080)
      .default(30),
    STALE_SCAN_REAP_POLL_INTERVAL_MS: z.coerce
      .number()
      .int()
      .min(60_000)
      .max(86_400_000)
      .default(900_000),
    STALE_SCAN_REAP_BATCH_SIZE: z.coerce
      .number()
      .int()
      .min(1)
      .max(500)
      .default(50),
    // P4.2 Task 6 (new ADR): an account whose deletion was requested but had
    // a `pending` scan_confirmations row at request time is finalized once
    // nothing is left pending -- this sweep's own poll cadence and batch
    // size, independent of the confirmation-reconciliation knobs above
    // (readiness, not staleness, is what gates a candidate here).
    ACCOUNT_DELETION_POLL_INTERVAL_MS: z.coerce
      .number()
      .int()
      .min(1_000)
      .max(86_400_000)
      .default(60_000),
    ACCOUNT_DELETION_BATCH_SIZE: z.coerce
      .number()
      .int()
      .min(1)
      .max(500)
      .default(50),
    CLOUDWATCH_METRICS_ENABLED: BooleanStringSchema.default(false),
    CLOUDWATCH_METRIC_NAMESPACE: z.string().min(1).default("VinylHound"),
    CLOUDWATCH_METRICS_INTERVAL_MS: z.coerce
      .number()
      .int()
      .min(30_000)
      .max(300_000)
      .default(60_000),
    ENVIRONMENT_NAME: z.string().min(1).default("development"),
  })
  .superRefine((value, ctx) => {
    validateInfrastructureConfig(value, ctx);
    if (value.QUEUE_DRIVER === "bullmq" && !value.REDIS_URL) {
      ctx.addIssue({
        code: "custom",
        path: ["REDIS_URL"],
        message: "REDIS_URL is required when QUEUE_DRIVER is bullmq.",
      });
    }
    if (value.QUEUE_DRIVER === "sqs" && !value.SQS_QUEUE_URL) {
      ctx.addIssue({
        code: "custom",
        path: ["SQS_QUEUE_URL"],
        message: "SQS_QUEUE_URL is required when QUEUE_DRIVER is sqs.",
      });
    }
    if (
      value.QUEUE_DRIVER === "sqs" &&
      !value.SQS_CONFIRMATION_PROCESSING_QUEUE_URL
    ) {
      ctx.addIssue({
        code: "custom",
        path: ["SQS_CONFIRMATION_PROCESSING_QUEUE_URL"],
        message:
          "SQS_CONFIRMATION_PROCESSING_QUEUE_URL is required when QUEUE_DRIVER is sqs.",
      });
    }
    if (
      value.QUEUE_DRIVER === "sqs" &&
      !value.SQS_CONFIRMATION_COMPLETION_QUEUE_URL
    ) {
      ctx.addIssue({
        code: "custom",
        path: ["SQS_CONFIRMATION_COMPLETION_QUEUE_URL"],
        message:
          "SQS_CONFIRMATION_COMPLETION_QUEUE_URL is required when QUEUE_DRIVER is sqs.",
      });
    }
  });

// apps/discovery (P4.1 Task 2, ADR-0025): a small standalone service that
// owns the MusicBrainz/Spotify adapters for staging/production. It holds no
// database or object-storage credentials — it is a stateless read path, not
// a system of record — which is why this schema does not extend
// InfrastructureConfigShape.
export const DiscoveryServiceConfigSchema = z
  .object({
    NODE_ENV: NodeEnvironmentSchema,
    // Deliberately not a bare PORT: apps/web (`next dev`/`next start`) reads
    // that same name from the identical shared root .env this app also
    // loads, and a same-name value here would silently move Next's own port
    // instead of this app's.
    DISCOVERY_SERVICE_PORT: z.coerce
      .number()
      .int()
      .min(1)
      .max(65_535)
      .default(4_001),
    // Only used to build MusicBrainz's required User-Agent string, matching
    // apps/web's own `VinylHound/0.1.0 (${APP_URL})` convention.
    APP_URL: z.url(),
    DISCOVERY_SERVICE_SHARED_SECRET: z.string().min(32),
    SPOTIFY_CLIENT_ID: OptionalNonEmptyStringSchema,
    SPOTIFY_CLIENT_SECRET: OptionalNonEmptyStringSchema,
    DEPLOYMENT_VERSION: z.string().min(1).default("development"),
    ENVIRONMENT_NAME: z.string().min(1).default("development"),
  })
  .superRefine((value, ctx) => {
    if (
      Boolean(value.SPOTIFY_CLIENT_ID) !== Boolean(value.SPOTIFY_CLIENT_SECRET)
    ) {
      ctx.addIssue({
        code: "custom",
        path: ["SPOTIFY_CLIENT_ID"],
        message: "Spotify client ID and secret must be provided together.",
      });
    }
  });

export type ServerConfig = z.infer<typeof ServerConfigSchema>;
export type DevelopmentWebConfig = z.infer<typeof DevelopmentWebConfigSchema>;
export type QueueWorkerConfig = z.infer<typeof QueueWorkerConfigSchema>;
export type DiscoveryServiceConfig = z.infer<
  typeof DiscoveryServiceConfigSchema
>;

export function loadDevelopmentWebConfig(
  environment: NodeJS.ProcessEnv = process.env,
): DevelopmentWebConfig {
  return DevelopmentWebConfigSchema.parse(environment);
}

export function loadServerConfig(
  environment: NodeJS.ProcessEnv = process.env,
): ServerConfig {
  return ServerConfigSchema.parse(environment);
}

export function loadQueueWorkerConfig(
  environment: NodeJS.ProcessEnv = process.env,
): QueueWorkerConfig {
  return QueueWorkerConfigSchema.parse(environment);
}

export function loadDiscoveryServiceConfig(
  environment: NodeJS.ProcessEnv = process.env,
): DiscoveryServiceConfig {
  return DiscoveryServiceConfigSchema.parse(environment);
}
