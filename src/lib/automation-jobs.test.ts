import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { after, test } from "node:test";

const dataDir = await mkdtemp(path.join(os.tmpdir(), "aitrade-automation-test-"));
const artifactDir = await mkdtemp(path.join(os.tmpdir(), "aitrade-automation-artifacts-"));
process.env.PGLITE_DATA_DIR = dataDir;
process.env.AITRADE_AUTOMATION_DATA_DIR = artifactDir;
process.env.AI_PROVIDER = "template";

const { getDb } = await import("./db.ts");
const { calculateEconomics } = await import("./economics.ts");
const { createAISourcingBatch } = await import("./ai-sourcing-repository.ts");
const { enqueueAutomationJob, runAutomationJobs } = await import("./automation-jobs.ts");
const { getAutomationArtifact } = await import("./automation-artifacts.ts");
const { approveListingContent, createListingDraft } = await import("./repo/content.ts");
const { saveOperationsBatch } = await import("./operations-repository.ts");
const { listPendingCalibrationProposals } = await import("./calibration-repository.ts");
const { deleteStoredImage, saveImageBuffer } = await import("./storage.ts");
import type { PipelineResult } from "./operations-pipeline.ts";

after(async () => {
  const db = await getDb();
  await db.close();
  await rm(dataDir, { recursive: true, force: true }).catch(() => undefined);
  await rm(artifactDir, { recursive: true, force: true }).catch(() => undefined);
});

async function createHypothesis(mode: "sandbox" | "live" = "sandbox") {
  const created = await createAISourcingBatch({
    marketCode: "US",
    platformCode: "amazon",
    category: "宠物清洁",
    brief: "验证可拆洗宠物梳的真实需求、报价和交付流程",
    actor: "自动化测试",
  }, { mode });
  const { getAISourcingBatch } = await import("./ai-sourcing-repository.ts");
  const batch = await getAISourcingBatch(created.runId, { mode });
  const hypothesis = batch?.hypotheses[0];
  assert.ok(hypothesis?.id);
  return hypothesis.id;
}

async function insertQuote(hypothesisId: string) {
  const db = await getDb();
  const shortlistId = randomUUID();
  const quoteId = randomUUID();
  await db.query(
    `INSERT INTO supplier_shortlists
      (id, hypothesis_id, supplier_name, platform, supplier_url, product_match, observed_at, created_by)
     VALUES ($1, $2, '自动化测试工厂', '1688', 'https://example.com/supplier', '规格已核验', NOW(), '测试采购')`,
    [shortlistId, hypothesisId],
  );
  await db.query(
    `INSERT INTO sourcing_supplier_quotes
      (id, hypothesis_id, supplier_shortlist_id, unit_price_cents, freight_per_unit_cents,
       duty_rate, landed_cost_cents, currency, moq, lead_time_days, sample_fee_cents, quote_url, observed_at, created_by)
     VALUES ($1, $2, $3, 1200, 100, 0.05, 1365, 'USD', 50, 20, 0, 'https://example.com/quote', NOW(), '测试采购')`,
    [quoteId, hypothesisId, shortlistId],
  );
  return quoteId;
}

test("quote changes enqueue idempotent recalculation and workers stay mode isolated", async () => {
  const db = await getDb();
  const sandboxHypothesis = await createHypothesis("sandbox");
  const liveHypothesis = await createHypothesis("live");
  await insertQuote(sandboxHypothesis);
  const liveQuoteId = await insertQuote(liveHypothesis);

  const before = await db.query<{ id: string; status: string; is_demo: boolean }>(
    `SELECT id, status, is_demo FROM automation_jobs
     WHERE kind = 'decision_recalculate' AND entity_id = ANY($1::text[])`,
    [[sandboxHypothesis, liveHypothesis]],
  );
  assert.equal(before.rows.length, 2);
  assert.ok(before.rows.every((row) => row.status === "queued"));

  const sandboxRun = await runAutomationJobs({ mode: "sandbox", kinds: ["decision_recalculate"] });
  assert.equal(sandboxRun.completed, 1);
  const after = await db.query<{ entity_id: string; status: string; attempt: number }>(
    `SELECT entity_id, status, attempt FROM automation_jobs
     WHERE kind = 'decision_recalculate' AND entity_id = ANY($1::text[])`,
    [[sandboxHypothesis, liveHypothesis]],
  );
  assert.equal(after.rows.find((row) => row.entity_id === sandboxHypothesis)?.status, "done");
  assert.equal(after.rows.find((row) => row.entity_id === liveHypothesis)?.status, "queued");

  await db.query("UPDATE sourcing_supplier_quotes SET sample_score = 92 WHERE id = $1", [liveQuoteId]);
  await db.query("DELETE FROM sourcing_supplier_quotes WHERE id = $1", [liveQuoteId]);
  const liveJobs = await db.query<{ cnt: string }>(
    "SELECT COUNT(*)::text AS cnt FROM automation_jobs WHERE kind = 'decision_recalculate' AND entity_id = $1",
    [liveHypothesis],
  );
  assert.equal(liveJobs.rows[0]?.cnt, "1");
  assert.equal((await runAutomationJobs({ mode: "live", kinds: ["decision_recalculate"] })).completed, 1);
});

test("first GO transition prepares an internal review only and never creates or publishes a case", async () => {
  const db = await getDb();
  const hypothesisId = await createHypothesis();
  await db.query(
    `INSERT INTO selection_decisions
      (id, hypothesis_id, decision, decision_score, opportunity_score, evidence_completeness, gates, blockers, metrics)
     VALUES ($1, $2, 'GO', 90, 80, 100, '[]'::jsonb, '[]'::jsonb, '{}'::jsonb)`,
    [randomUUID(), hypothesisId],
  );
  await db.query("UPDATE selection_decisions SET decision_score = 91 WHERE hypothesis_id = $1", [hypothesisId]);
  const jobs = await db.query<{ cnt: string }>(
    "SELECT COUNT(*)::text AS cnt FROM automation_jobs WHERE kind = 'go_validation_prepare' AND entity_id = $1",
    [hypothesisId],
  );
  assert.equal(jobs.rows[0]?.cnt, "1");

  const result = await runAutomationJobs({ mode: "sandbox", kinds: ["go_validation_prepare"] });
  assert.equal(result.completed, 1);
  const stored = await db.query<{ result_json: Record<string, unknown> }>(
    "SELECT result_json FROM automation_jobs WHERE kind = 'go_validation_prepare' AND entity_id = $1",
    [hypothesisId],
  );
  assert.equal(stored.rows[0]?.result_json.caseCreated, false);
  assert.equal(stored.rows[0]?.result_json.published, false);
  const productCases = await db.query<{ cnt: string }>(
    "SELECT COUNT(*)::text AS cnt FROM product_cases WHERE source_code = 'ai_sourcing' AND source_record_id = $1",
    [hypothesisId],
  );
  assert.equal(productCases.rows[0]?.cnt, "0");
});

test("failed jobs retry with bounded attempts and become dead without blocking the queue", async () => {
  const db = await getDb();
  const entityId = randomUUID();
  const jobId = await db.transaction((tx) => enqueueAutomationJob(tx, {
    kind: "media_pack_prepare",
    entityId,
    dedupeKey: entityId,
    isDemo: true,
    payload: {},
  }));
  const first = await runAutomationJobs({ mode: "sandbox", kinds: ["media_pack_prepare"] });
  assert.equal(first.failed, 1);
  let job = await db.query<{ status: string; attempt: number; last_error: string }>(
    "SELECT status, attempt, last_error FROM automation_jobs WHERE id = $1",
    [jobId],
  );
  assert.equal(job.rows[0]?.status, "queued");
  assert.equal(job.rows[0]?.attempt, 1);
  assert.match(job.rows[0]?.last_error ?? "", /未找到/);

  const firstAttempt = job.rows[0];

  await db.query(
    "UPDATE automation_jobs SET attempt = 0, max_attempts = 1, available_at = NOW() - INTERVAL '1 minute' WHERE id = $1",
    [jobId],
  );
  const second = await runAutomationJobs({ mode: "sandbox", kinds: ["media_pack_prepare"] });
  assert.equal(second.dead, 1);
  const finalJob = await db.query<{ status: string; attempt: number }>(
    "SELECT status, attempt FROM automation_jobs WHERE id = $1",
    [jobId],
  );
  assert.deepEqual(finalJob.rows[0], { status: "dead", attempt: 1 });
  assert.equal(firstAttempt?.attempt, 1);
});

test("expired worker leases are recovered until the retry limit", async () => {
  const db = await getDb();
  const jobId = await db.transaction((tx) => enqueueAutomationJob(tx, {
    kind: "media_pack_prepare",
    entityId: randomUUID(),
    dedupeKey: randomUUID(),
    isDemo: true,
  }));
  await db.query(
    `UPDATE automation_jobs
     SET status = 'running', attempt = 1, lease_until = NOW() - INTERVAL '1 minute'
     WHERE id = $1`,
    [jobId],
  );
  const recovered = await runAutomationJobs({ mode: "sandbox", kinds: ["media_pack_prepare"] });
  assert.equal(recovered.failed, 1);
  const row = await db.query<{ status: string; attempt: number; lease_until: string | null }>(
    "SELECT status, attempt, lease_until FROM automation_jobs WHERE id = $1",
    [jobId],
  );
  assert.equal(row.rows[0]?.status, "queued");
  assert.equal(row.rows[0]?.attempt, 2);
  assert.equal(row.rows[0]?.lease_until, null);

  await db.query(
    `UPDATE automation_jobs SET max_attempts = 2, available_at = NOW() - INTERVAL '1 second' WHERE id = $1`,
    [jobId],
  );
  await db.query(
    `UPDATE automation_jobs SET status = 'running', lease_until = NOW() - INTERVAL '1 second' WHERE id = $1`,
    [jobId],
  );
  const exhausted = await runAutomationJobs({ mode: "sandbox", kinds: ["media_pack_prepare"] });
  assert.equal(exhausted.claimed, 0);
  const dead = await db.query<{ status: string }>("SELECT status FROM automation_jobs WHERE id = $1", [jobId]);
  assert.equal(dead.rows[0]?.status, "dead");
});

test("one-shot enqueue keys are idempotent and separated by sandbox/live", async () => {
  const db = await getDb();
  const ids: string[] = [];
  for (const isDemo of [true, true, false]) {
    ids.push(await db.transaction((tx) => enqueueAutomationJob(tx, {
      kind: "media_pack_prepare",
      entityId: "case-fixed",
      dedupeKey: "version-fixed",
      isDemo,
      repeatable: false,
    })));
  }
  assert.equal(ids[0], ids[1]);
  assert.notEqual(ids[0], ids[2]);
  const rows = await db.query<{ cnt: string }>(
    "SELECT COUNT(*)::text AS cnt FROM automation_jobs WHERE kind = 'media_pack_prepare' AND dedupe_key = 'version-fixed'",
  );
  assert.equal(rows.rows[0]?.cnt, "2");
});

test("human content approval atomically queues a gated downloadable package", async () => {
  const db = await getDb();
  const caseId = randomUUID();
  const costModelId = randomUUID();
  const supplierId = randomUUID();
  const rfqId = randomUUID();
  const quoteId = randomUUID();
  const assetId = randomUUID();
  const mainImage = await saveImageBuffer(
    Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Wl2nS8AAAAASUVORK5CYII=", "base64"),
    "main.png",
  );
  const assumptions = {
    currency: "USD",
    salePriceCents: 2999,
    landedCostCents: 900,
    fbaFeeCents: 450,
    referralRate: 0.15,
    adRate: 0.1,
    returnRate: 0.05,
    returnProcessingCents: 200,
    returnRecoveryRate: 0.3,
    couponCents: 0,
    storageCents: 40,
    otherCostCents: 50,
    oneTimeFixedCostCents: 0,
    initialOrderUnits: 100,
  };
  await db.query(
    `INSERT INTO product_cases
      (id, asin, marketplace, category, title, competitor_price_cents, owner, evidence_score, is_demo, currency)
     VALUES ($1, $2, 'US', '宠物清洁', '可拆洗宠物梳', 2999, '测试运营', 80, TRUE, 'USD')`,
    [caseId, `B0AUTO${randomUUID().replaceAll("-", "").slice(0, 8).toUpperCase()}`],
  );
  await db.query(
    "INSERT INTO cost_models (id, case_id, version, assumptions, results, created_by) VALUES ($1, $2, 1, $3::jsonb, $4::jsonb, '测试运营')",
    [costModelId, caseId, JSON.stringify(assumptions), JSON.stringify(calculateEconomics(assumptions))],
  );
  await db.query(
    "INSERT INTO suppliers (id, name, platform, url, is_demo) VALUES ($1, '定标工厂', '1688', 'https://example.com', TRUE)",
    [supplierId],
  );
  await db.query(
    "INSERT INTO rfqs (id, case_id, supplier_id, status) VALUES ($1, $2, $3, 'quote_received')",
    [rfqId, caseId, supplierId],
  );
  await db.query(
    `INSERT INTO quotes
      (id, rfq_id, unit_price_cents, freight_per_unit_cents, duty_rate, quality_score, moq, lead_time_days,
       sample_fee_cents, raw_payload, currency, observed_at)
     VALUES ($1, $2, 900, 0, 0, 90, 100, 20, 0, '{}'::jsonb, 'USD', NOW())`,
    [quoteId, rfqId],
  );
  await db.query(
    `INSERT INTO supplier_selections
      (id, case_id, supplier_id, quote_id, cost_model_id, selected_by, score_snapshot)
     VALUES ($1, $2, $3, $4, $5, '测试采购', '{}'::jsonb)`,
    [randomUUID(), caseId, supplierId, quoteId, costModelId],
  );
  await db.query(
    `INSERT INTO assets (id, case_id, asset_type, file_url, status, metadata)
     VALUES ($1, $2, 'main_image', $3, 'approved',
       $4::jsonb)`,
    [assetId, caseId, mainImage.publicUrl ?? `/api/assets/${mainImage.storageKey}`, JSON.stringify({
      storageKey: mainImage.storageKey,
      originalName: mainImage.originalName,
      width: 1,
      height: 1,
      sizeBytes: mainImage.size,
    })],
  );
  const draft = await createListingDraft(caseId, {
    brand: "PetClean",
    title: "PetClean Self Cleaning Pet Grooming Brush for Long Hair",
    bullets: [
      "Self cleaning design removes loose hair quickly",
      "Ergonomic handle for comfortable daily grooming",
      "Durable materials for long term use",
      "Suitable for cats and dogs with long hair",
      "Easy to clean and store after each use",
    ],
    description: "A practical grooming brush for households with long haired pets.",
    searchTerms: "pet grooming brush self cleaning long hair",
  }, "内容编辑", { mode: "sandbox" });
  assert.equal(draft.preflight.passed, true);

  const approved = await approveListingContent(caseId, "终审人", "已逐条核对声明、主图与实物样品", { mode: "sandbox" });
  assert.equal(approved.automation.completed, 1);
  const job = await db.query<{ id: string; status: string; result_json: Record<string, unknown> }>(
    `SELECT id, status, result_json FROM automation_jobs
     WHERE kind = 'media_pack_prepare' AND entity_id = $1`,
    [caseId],
  );
  assert.equal(job.rows[0]?.status, "done");
  assert.equal(job.rows[0]?.result_json.prepared, true);
  assert.equal(job.rows[0]?.result_json.published, false);
  const artifact = await getAutomationArtifact(job.rows[0]!.id, "sandbox");
  assert.ok(artifact);
  assert.equal(artifact.bytes.subarray(0, 2).toString(), "PK");
  const entries = new Map<string, string>();
  let offset = 0;
  while (artifact.bytes.readUInt32LE(offset) === 0x04034b50) {
    const size = artifact.bytes.readUInt32LE(offset + 18);
    const nameLength = artifact.bytes.readUInt16LE(offset + 26);
    const extraLength = artifact.bytes.readUInt16LE(offset + 28);
    const name = artifact.bytes.subarray(offset + 30, offset + 30 + nameLength).toString("utf8");
    const dataStart = offset + 30 + nameLength + extraLength;
    entries.set(name, artifact.bytes.subarray(dataStart, dataStart + size).toString("utf8"));
    offset = dataStart + size;
  }
  assert.ok(entries.has("01-listing-copy.txt"));
  assert.ok(entries.has("02-amazon-flat-file.tsv"));
  assert.ok([...entries.keys()].some((name) => name.startsWith("images/")));
  const manifest = JSON.parse(entries.get("manifest.json") ?? "{}") as Record<string, unknown>;
  assert.equal(manifest.humanContentReviewRequired, true);
  assert.equal(manifest.externalActions, "none");
  assert.equal(await getAutomationArtifact(job.rows[0]!.id, "live"), null);
  const listing = await db.query<{ status: string }>(
    "SELECT status FROM channel_listing_versions WHERE id = $1",
    [approved.channelVersionId],
  );
  assert.equal(listing.rows[0]?.status, "content_approved");
  await deleteStoredImage(mainImage.storageKey);
});

test("settlement save transaction queues a calibration proposal without changing cost models", async () => {
  const db = await getDb();
  const before = await db.query<{ cnt: string }>("SELECT COUNT(*)::text AS cnt FROM cost_models");
  const saved = await saveOperationsBatch({
    label: "自动化结算测试",
    marketplace: "US",
    currency: "USD",
    createdBy: "测试运营",
    result: { periods: [], warnings: [], settlement: null, inventory: null } as unknown as PipelineResult,
  }, { mode: "sandbox" });
  assert.equal(saved.automation?.completed, 1);
  const proposal = await db.query<{ status: string; suggestion: Record<string, unknown> }>(
    "SELECT status, suggestion FROM calibration_proposals WHERE batch_id = $1 AND is_demo = TRUE",
    [saved.id],
  );
  assert.equal(proposal.rows[0]?.status, "pending");
  assert.ok(proposal.rows[0]?.suggestion.scope);
  const sandboxProposals = await listPendingCalibrationProposals(20, { mode: "sandbox" });
  const liveProposals = await listPendingCalibrationProposals(20, { mode: "live" });
  assert.ok(sandboxProposals.some((item) => item.batchId === saved.id));
  assert.ok(!liveProposals.some((item) => item.batchId === saved.id));
  const after = await db.query<{ cnt: string }>("SELECT COUNT(*)::text AS cnt FROM cost_models");
  assert.equal(after.rows[0]?.cnt, before.rows[0]?.cnt);

  await assert.rejects(() => saveOperationsBatch({
    label: "应回滚的结算批次",
    marketplace: "US",
    currency: "USD",
    createdBy: "测试运营",
    result: {
      periods: [{ skuKey: null, periodKey: "2026-11", units: 1, contribution: { netRevenueCents: 100, contributionProfitCents: 20 } }],
      warnings: [],
    } as unknown as PipelineResult,
  }, { mode: "sandbox" }));
  const rolledBack = await db.query<{ cnt: string }>(
    "SELECT COUNT(*)::text AS cnt FROM operations_settlement_batches WHERE label = '应回滚的结算批次'",
  );
  assert.equal(rolledBack.rows[0]?.cnt, "0");
});
