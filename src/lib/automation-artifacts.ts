import { randomUUID } from "node:crypto";
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import path from "node:path";
import type { AppMode } from "./app-mode.ts";
import { getDb } from "./db.ts";
import { getRuntimeDataPath } from "./runtime-paths.ts";

export type AutomationArtifact = {
  id: string;
  jobId: string;
  entityId: string;
  filename: string;
  mimeType: string;
  byteSize: number;
  metadata: Record<string, unknown>;
  createdAt: string;
};

type ArtifactRow = {
  id: string;
  job_id: string;
  entity_id: string;
  filename: string;
  mime_type: string;
  byte_size: number;
  metadata: Record<string, unknown>;
  created_at: string;
};

function mapArtifact(row: ArtifactRow): AutomationArtifact {
  return {
    id: row.id,
    jobId: row.job_id,
    entityId: row.entity_id,
    filename: row.filename,
    mimeType: row.mime_type,
    byteSize: Number(row.byte_size),
    metadata: row.metadata ?? {},
    createdAt: row.created_at,
  };
}

function artifactDirectory(isDemo: boolean): string {
  const configuredRoot = process.env.AITRADE_AUTOMATION_DATA_DIR?.trim();
  const root = configuredRoot
    ? path.resolve(configuredRoot)
    : getRuntimeDataPath("aitrade-automation");
  return path.join(root, isDemo ? "sandbox" : "live");
}

export async function saveAutomationArtifact(input: {
  jobId: string;
  entityId: string;
  isDemo: boolean;
  filename: string;
  mimeType: string;
  bytes: Buffer;
  metadata?: Record<string, unknown>;
}): Promise<AutomationArtifact> {
  const db = await getDb();
  const directory = artifactDirectory(input.isDemo);
  const storageKey = `${input.jobId}.zip`;
  await mkdir(directory, { recursive: true });
  const temporaryPath = path.join(directory, `.${randomUUID()}.tmp`);
  const finalPath = path.join(directory, storageKey);
  await writeFile(temporaryPath, input.bytes);
  await rename(temporaryPath, finalPath);
  const result = await db.query<ArtifactRow>(
    `INSERT INTO automation_artifacts
      (id, job_id, entity_id, is_demo, storage_key, filename, mime_type, byte_size, metadata)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9::jsonb)
     ON CONFLICT (job_id) DO UPDATE SET
       entity_id = EXCLUDED.entity_id,
       is_demo = EXCLUDED.is_demo,
       storage_key = EXCLUDED.storage_key,
       filename = EXCLUDED.filename,
       mime_type = EXCLUDED.mime_type,
       byte_size = EXCLUDED.byte_size,
       metadata = EXCLUDED.metadata
     RETURNING *`,
    [
      randomUUID(),
      input.jobId,
      input.entityId,
      input.isDemo,
      storageKey,
      input.filename,
      input.mimeType,
      input.bytes.length,
      JSON.stringify(input.metadata ?? {}),
    ],
  );
  return mapArtifact(result.rows[0]!);
}

export async function getAutomationArtifact(jobId: string, mode: AppMode): Promise<{
  artifact: AutomationArtifact;
  bytes: Buffer;
} | null> {
  const db = await getDb();
  const demo = mode === "sandbox";
  const result = await db.query<ArtifactRow & { storage_key: string; is_demo: boolean; status: string }>(
    `SELECT a.*, j.status
     FROM automation_artifacts a
     JOIN automation_jobs j ON j.id = a.job_id
     WHERE a.job_id = $1 AND a.is_demo = $2 AND j.is_demo = $2 AND j.status = 'done'`,
    [jobId, demo],
  );
  const row = result.rows[0];
  if (!row) return null;
  if (!/^[a-f0-9-]+\.zip$/i.test(row.storage_key)) throw new Error("自动化产物路径无效");
  const bytes = await readFile(path.join(artifactDirectory(demo), row.storage_key));
  return { artifact: mapArtifact(row), bytes };
}
