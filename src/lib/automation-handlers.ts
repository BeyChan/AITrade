import { randomUUID } from "node:crypto";
import type { AppMode } from "./app-mode.ts";
import { saveAutomationArtifact } from "./automation-artifacts.ts";
import type { AutomationJob } from "./automation-jobs.ts";
import { refreshAISelectionDecision } from "./ai-sourcing-repo/decisions.ts";
import { loadHypothesisContext } from "./ai-sourcing-repo/mappers.ts";
import { getCalibrationSuggestionForScope } from "./calibration-repository.ts";
import { getDb } from "./db.ts";
import { prepareMediaPack } from "./media-pack.ts";

export async function executeAutomationJob(
  job: AutomationJob,
  options: { mode: AppMode },
): Promise<Record<string, unknown>> {
  switch (job.kind) {
    case "decision_recalculate": {
      const decision = await refreshAISelectionDecision(job.entityId, { mode: options.mode });
      return {
        decision: decision.decision,
        evidenceCompleteness: decision.evidenceCompleteness,
        blockers: decision.blockers,
        externalActions: "none",
      };
    }
    case "go_validation_prepare": {
      const context = await loadHypothesisContext(job.entityId, { mode: options.mode });
      if (!context) throw new Error("机会假设不存在，不能准备立项验证");
      const decision = await refreshAISelectionDecision(job.entityId, { mode: options.mode });
      if (decision.decision !== "GO") {
        return {
          prepared: false,
          reason: "latest_deterministic_decision_is_not_go",
          decision: decision.decision,
          caseCreated: false,
          published: false,
          externalActions: "none",
        };
      }
      return {
        prepared: true,
        status: context.hypothesis.productCaseId ? "case_already_exists" : "awaiting_human_promotion",
        caseId: context.hypothesis.productCaseId,
        caseCreated: false,
        published: false,
        externalActions: "none",
      };
    }
    case "media_pack_prepare": {
      const result = await prepareMediaPack(job.entityId, options.mode);
      if (!result.allowed) {
        return { prepared: false, gate: result.gate, published: false, externalActions: "none" };
      }
      const artifact = await saveAutomationArtifact({
        jobId: job.id,
        entityId: job.entityId,
        isDemo: job.isDemo,
        filename: result.pack.filename,
        mimeType: "application/zip",
        bytes: result.pack.buffer,
        metadata: {
          imageCount: result.pack.imageCount,
          videoCount: result.pack.videoCount,
          channelVersionId: job.payload.channelVersionId ?? null,
          humanContentApprovalRechecked: true,
          published: false,
        },
      });
      return {
        prepared: true,
        artifactId: artifact.id,
        filename: artifact.filename,
        byteSize: artifact.byteSize,
        imageCount: result.pack.imageCount,
        videoCount: result.pack.videoCount,
        published: false,
        externalActions: "none",
      };
    }
    case "calibration_proposal_prepare": {
      const db = await getDb();
      const demo = options.mode === "sandbox";
      const batch = await db.query<{ marketplace: string; currency: string }>(
        `SELECT marketplace, currency FROM operations_settlement_batches
         WHERE id = $1 AND is_demo = $2`,
        [job.entityId, demo],
      );
      const row = batch.rows[0];
      if (!row) throw new Error("实盘结算批次不存在，不能生成校准提案");
      const suggestion = await getCalibrationSuggestionForScope({
        marketplace: row.marketplace,
        currency: row.currency,
        salePriceCents: 0,
      }, { mode: options.mode });
      const proposalId = randomUUID();
      await db.query(
        `INSERT INTO calibration_proposals
          (id, batch_id, is_demo, status, suggestion, created_by)
         VALUES ($1, $2, $3, 'pending', $4::jsonb, 'system')
         ON CONFLICT (batch_id, is_demo) DO UPDATE SET
           status = 'pending', suggestion = EXCLUDED.suggestion, updated_at = NOW()
         RETURNING id`,
        [proposalId, job.entityId, demo, JSON.stringify(suggestion)],
      );
      return {
        proposalId,
        status: suggestion.status,
        scope: suggestion.scope,
        sampleSkuCount: suggestion.sampleSkuCount,
        totalUnits: suggestion.totalUnits,
        costModelChanged: false,
        humanReviewRequired: true,
        externalActions: "none",
      };
    }
  }
}
