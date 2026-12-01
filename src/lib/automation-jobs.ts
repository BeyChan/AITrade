import { randomUUID } from "node:crypto";
import { getDb } from "./db.ts";
import { isDemoMode, resolveAppMode, type AppMode, type ModeOptions } from "./app-mode.ts";

type AppDatabase = Awaited<ReturnType<typeof getDb>>;

export const AUTOMATION_JOB_KINDS = [
  "decision_recalculate",
  "go_validation_prepare",
  "media_pack_prepare",
  "calibration_proposal_prepare",
] as const;

export type AutomationJobKind = (typeof AUTOMATION_JOB_KINDS)[number];
export type AutomationJobStatus = "queued" | "running" | "done" | "dead";

export type AutomationJob = {
  id: string;
  kind: AutomationJobKind;
  entityId: string;
  dedupeKey: string;
  isDemo: boolean;
  status: AutomationJobStatus;
  payload: Record<string, unknown>;
  resultJson: Record<string, unknown>;
  attempt: number;
  maxAttempts: number;
  availableAt: string;
  leaseUntil: string | null;
  lastError: string | null;
  createdBy: string;
  createdAt: string;
  updatedAt: string;
};

type AutomationJobRow = {
  id: string;
  kind: AutomationJobKind;
  entity_id: string;
  dedupe_key: string;
  is_demo: boolean;
  status: AutomationJobStatus;
  payload: Record<string, unknown>;
  result_json: Record<string, unknown>;
  attempt: number;
  max_attempts: number;
  available_at: string;
  lease_until: string | null;
  last_error: string | null;
  created_by: string;
  created_at: string;
  updated_at: string;
};

type Queryable = {
  query<T>(query: string, params?: unknown[]): Promise<{ rows: T[]; rowCount?: number | null }>;
};

function mapJob(row: AutomationJobRow): AutomationJob {
  return {
    id: row.id,
    kind: row.kind,
    entityId: row.entity_id,
    dedupeKey: row.dedupe_key,
    isDemo: row.is_demo,
    status: row.status,
    payload: row.payload ?? {},
    resultJson: row.result_json ?? {},
    attempt: Number(row.attempt),
    maxAttempts: Number(row.max_attempts),
    availableAt: row.available_at,
    leaseUntil: row.lease_until,
    lastError: row.last_error,
    createdBy: row.created_by,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export async function enqueueAutomationJob(
  tx: Queryable,
  input: {
    kind: AutomationJobKind;
    entityId: string;
    dedupeKey: string;
    isDemo: boolean;
    payload?: Record<string, unknown>;
    createdBy?: string;
    repeatable?: boolean;
    delaySeconds?: number;
  },
): Promise<string> {
  const id = randomUUID();
  const delay = Math.max(0, Math.min(300, input.delaySeconds ?? 0));
  const result = await tx.query<{ id: string }>(
    `INSERT INTO automation_jobs
      (id, kind, entity_id, dedupe_key, is_demo, payload, created_by, available_at)
     VALUES ($1, $2, $3, $4, $5, $6::jsonb, $7, NOW() + ($8 * INTERVAL '1 second'))
     ON CONFLICT (kind, dedupe_key, is_demo) DO UPDATE SET
       status = CASE WHEN automation_jobs.status = 'running' THEN 'running' ELSE 'queued' END,
       payload = EXCLUDED.payload,
       result_json = CASE WHEN automation_jobs.status = 'running' THEN automation_jobs.result_json ELSE '{}'::jsonb END,
       attempt = CASE WHEN automation_jobs.status = 'running' THEN automation_jobs.attempt ELSE 0 END,
       max_attempts = CASE WHEN automation_jobs.status = 'running' THEN automation_jobs.max_attempts ELSE 5 END,
       available_at = CASE WHEN automation_jobs.status = 'running' THEN automation_jobs.available_at ELSE EXCLUDED.available_at END,
       lease_until = CASE WHEN automation_jobs.status = 'running' THEN automation_jobs.lease_until ELSE NULL END,
       last_error = NULL,
       updated_at = NOW()
     WHERE $9
     RETURNING id`,
    [
      id,
      input.kind,
      input.entityId,
      input.dedupeKey,
      input.isDemo,
      JSON.stringify(input.payload ?? {}),
      input.createdBy?.trim() || "system",
      delay,
      input.repeatable ?? true,
    ],
  );
  if (result.rows[0]) return result.rows[0].id;
  const existing = await tx.query<{ id: string }>(
    `SELECT id FROM automation_jobs
     WHERE kind = $1 AND dedupe_key = $2 AND is_demo = $3`,
    [input.kind, input.dedupeKey, input.isDemo],
  );
  return existing.rows[0]?.id ?? id;
}

async function claimNextJob(
  db: AppDatabase,
  isDemo: boolean,
  kinds?: AutomationJobKind[],
): Promise<AutomationJob | null> {
  return db.transaction(async (tx) => {
    await tx.query(
      `UPDATE automation_jobs
       SET status = 'dead', last_error = COALESCE(last_error, '') || ' [worker lease expired]', updated_at = NOW()
       WHERE is_demo = $1 AND status = 'running' AND lease_until <= NOW() AND attempt >= max_attempts`,
      [isDemo],
    );
    const kindFilter = kinds && kinds.length > 0
      ? `AND kind IN (${kinds.map((_, index) => `$${index + 2}`).join(", ")})`
      : "";
    const params: unknown[] = [isDemo, ...(kinds ?? [])];
    const result = await tx.query<AutomationJobRow>(
      `SELECT * FROM automation_jobs
       WHERE is_demo = $1 ${kindFilter}
         AND ((status = 'queued' AND available_at <= NOW())
           OR (status = 'running' AND lease_until <= NOW() AND attempt < max_attempts))
       ORDER BY available_at ASC, created_at ASC
       LIMIT 1
       FOR UPDATE SKIP LOCKED`,
      params,
    );
    const row = result.rows[0];
    if (!row) return null;
    const claimed = await tx.query<AutomationJobRow>(
      `UPDATE automation_jobs
       SET status = 'running', attempt = attempt + 1,
           lease_until = NOW() + INTERVAL '2 minutes', last_error = NULL, updated_at = NOW()
       WHERE id = $1
       RETURNING *`,
      [row.id],
    );
    return claimed.rows[0] ? mapJob(claimed.rows[0]) : null;
  });
}

async function executeJob(job: AutomationJob, mode: AppMode): Promise<Record<string, unknown>> {
  const { executeAutomationJob } = await import("./automation-handlers.ts");
  return executeAutomationJob(job, { mode });
}

async function completeJob(db: AppDatabase, job: AutomationJob, result: Record<string, unknown>) {
  await db.transaction(async (tx) => {
    const updated = await tx.query<{ id: string }>(
      `UPDATE automation_jobs
       SET status = 'done', result_json = $2::jsonb, last_error = NULL,
           lease_until = NULL, updated_at = NOW()
       WHERE id = $1 AND status = 'running' AND attempt = $3
       RETURNING id`,
      [job.id, JSON.stringify(result), job.attempt],
    );
    if (!updated.rows[0]) throw new Error("自动化任务租约已失效，结果未覆盖其他执行");
    await tx.query(
      `INSERT INTO audit_logs (id, actor, action, entity_type, entity_id, details, is_demo)
       VALUES ($1, 'system', 'automation.job_completed', 'automation_job', $2, $3::jsonb, $4)`,
      [randomUUID(), job.id, JSON.stringify({ kind: job.kind, entityId: job.entityId, result }), job.isDemo],
    );
  });
}

async function failJob(db: AppDatabase, job: AutomationJob, error: unknown) {
  const message = (error instanceof Error ? error.message : String(error)).slice(0, 1000);
  await db.transaction(async (tx) => {
    await tx.query(
      `UPDATE automation_jobs
       SET status = CASE WHEN attempt >= max_attempts THEN 'dead' ELSE 'queued' END,
           last_error = $2,
           available_at = CASE WHEN attempt >= max_attempts THEN available_at ELSE NOW() + (POWER(2, LEAST(attempt - 1, 6)) * 5 * INTERVAL '1 second') END,
           lease_until = NULL, updated_at = NOW()
       WHERE id = $1 AND status = 'running' AND attempt = $3`,
      [job.id, message, job.attempt],
    );
    await tx.query(
      `INSERT INTO audit_logs (id, actor, action, entity_type, entity_id, details, is_demo)
       VALUES ($1, 'system', 'automation.job_failed', 'automation_job', $2, $3::jsonb, $4)`,
      [randomUUID(), job.id, JSON.stringify({ kind: job.kind, entityId: job.entityId, attempt: job.attempt, error: message }), job.isDemo],
    );
  });
}

export async function runAutomationJobs(
  options?: ModeOptions & { limit?: number; kinds?: AutomationJobKind[] },
) {
  const db = await getDb();
  const mode = await resolveAppMode(options?.mode);
  const demo = isDemoMode(mode);
  const limit = Math.max(1, Math.min(100, options?.limit ?? 20));
  const summary = { claimed: 0, completed: 0, failed: 0, dead: 0 };
  while (summary.claimed < limit) {
    const job = await claimNextJob(db, demo, options?.kinds);
    if (!job) break;
    summary.claimed += 1;
    try {
      const result = await executeJob(job, mode);
      await completeJob(db, job, result);
      summary.completed += 1;
    } catch (error) {
      await failJob(db, job, error);
      summary.failed += 1;
      if (job.attempt >= job.maxAttempts) summary.dead += 1;
    }
  }
  return summary;
}
