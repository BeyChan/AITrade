import assert from "node:assert/strict";
import { test } from "node:test";
import { attachResearchPriority } from "./ai-provider.ts";
import { DEFAULT_SOURCING_THRESHOLDS, type HypothesisDraft } from "./ai-sourcing.ts";
import {
  buildStructuredHypothesis,
  defaultEvidenceRequirements,
  explainResearchPriority,
  normalizeStoredStructuredHypothesis,
  type StructuredHypothesis,
} from "./structured-hypothesis.ts";

const generatedAt = "2026-11-28T08:00:00.000Z";
const evidenceMinimums = {
  competitors: DEFAULT_SOURCING_THRESHOLDS.minCompetitors,
  reviews: DEFAULT_SOURCING_THRESHOLDS.minReviewSamples,
  suppliers: DEFAULT_SOURCING_THRESHOLDS.minSuppliers,
  quotes: DEFAULT_SOURCING_THRESHOLDS.minQuotes,
};
const base: HypothesisDraft = {
  concept: "可拆洗宠物梳",
  targetUser: "养长毛犬的城市用户",
  painPoint: "浮毛难清理",
  differentiator: "一键推针结构",
  recommendedPriceCents: 2999,
  expectedMarginRate: 0.24,
  firstOrderBudgetCents: 120_000,
  mainRisks: ["开模成本", "尺寸适配"],
  supplierKeywords: ["宠物梳"],
  competitorQueries: ["deshedding brush"],
  reviewQueries: ["brush difficult to clean"],
};

function structured(source: HypothesisDraft = base): StructuredHypothesis {
  const priority = explainResearchPriority({
    hypothesis: source,
    category: "宠物清洁",
    currency: "USD",
    fxRateToUsd: 1,
  });
  return buildStructuredHypothesis({
    source,
    category: "宠物清洁",
    context: { currency: "USD", fxRateToUsd: 1 },
    priorityScore: priority.score,
    rank: 1,
    generation: { provider: "template", model: "deterministic", generatedAt },
    evidenceMinimums,
  });
}

test("model output cannot claim verification or supply authoritative evidence links", () => {
  const value = structured({
    ...base,
    assumptions: [{
      id: "fake",
      kind: "user",
      statement: "所有用户都会购买",
      falsificationTest: "观察退货与拒绝购买",
      status: "supported",
      evidenceIds: ["https://fake.example"],
    }],
    evidenceRequirements: [{ evidenceType: "review_research", minimumCount: 0, required: false }],
    priorityRationale: "需求已经被验证",
  });

  assert.equal(value.assumptions[0]?.status, "unverified");
  assert.deepEqual(value.assumptions[0]?.evidenceIds, []);
  assert.deepEqual(value.evidenceLinks, []);
  assert.equal(value.priorityExplanation.evidenceStatus, "unverified");
  assert.equal(value.priorityExplanation.computedBy, "deterministic");
  assert.equal(value.humanProposal.status, "draft");
  assert.equal(value.generation.synthetic, true);
});

test("structured evidence requirements never lower deterministic minimums", () => {
  const value = structured({
    ...base,
    evidenceRequirements: [
      { evidenceType: "competitor_scan", minimumCount: 1, sourceGuidance: "只采一条" },
      { evidenceType: "review_research", minimumCount: 500, sourceGuidance: "扩展样本" },
      { evidenceType: "invented_type", minimumCount: 100 },
    ],
  });

  const requirements = value.evidenceRequirements;
  assert.equal(requirements.length, 8);
  assert.equal(requirements.find((item) => item.evidenceType === "competitor_scan")?.minimumCount, 20);
  assert.equal(requirements.find((item) => item.evidenceType === "review_research")?.minimumCount, 500);
  assert.ok(requirements.every((item) => item.required));
  assert.ok(defaultEvidenceRequirements(evidenceMinimums).every((item) => item.minimumCount >= 1));
});

test("priority remains deterministic and equivalent FX inputs produce equal scores and ranks", () => {
  const usd = { ...base, recommendedPriceCents: 200_000, firstOrderBudgetCents: 600_000 };
  const cny = { ...base, recommendedPriceCents: 1_420_000, firstOrderBudgetCents: 4_260_000 };
  const usdRanked = attachResearchPriority([usd, { ...usd, expectedMarginRate: 0.29 }], "家居", {
    currency: "USD",
    fxRateToUsd: 1,
  }, { provider: "template", model: "deterministic", generatedAt });
  const cnyRanked = attachResearchPriority([cny, { ...cny, expectedMarginRate: 0.29 }], "家居", {
    currency: "CNY",
    fxRateToUsd: 7.1,
  }, { provider: "template", model: "deterministic", generatedAt });

  assert.deepEqual(
    usdRanked.map((item) => ({ score: item.priorityScore, rank: item.structuredHypothesis.priorityExplanation.rank })),
    cnyRanked.map((item) => ({ score: item.priorityScore, rank: item.structuredHypothesis.priorityExplanation.rank })),
  );
  assert.equal(usdRanked[1]?.structuredHypothesis.priorityExplanation.rank, 1);
  assert.equal(usdRanked[0]?.structuredHypothesis.priorityExplanation.rank, 2);
});

test("stored structured data is safely normalized without trusting verification claims", () => {
  const original = structured();
  const restored = normalizeStoredStructuredHypothesis({
    ...original,
    assumptions: [{ ...original.assumptions[0], kind: "pain", status: "supported", evidenceIds: ["ev-1", "ev-1", ""] }],
    evidenceLinks: [
      { requirementId: "requirement-review_research", evidenceId: "ev-1", relation: "supports" },
      { requirementId: "", evidenceId: "ev-2", relation: "unknown" },
    ],
  });

  assert.equal(restored?.assumptions[0]?.kind, "pain");
  assert.equal(restored?.assumptions[0]?.status, "unverified");
  assert.deepEqual(restored?.assumptions[0]?.evidenceIds, ["ev-1"]);
  assert.deepEqual(restored?.evidenceLinks, [{
    requirementId: "requirement-review_research",
    evidenceId: "ev-1",
    relation: "supports",
  }]);
  assert.equal(normalizeStoredStructuredHypothesis(null), null);
  assert.equal(normalizeStoredStructuredHypothesis({ ...original, generation: { generatedAt: "not-a-date" } }), null);
  assert.equal(normalizeStoredStructuredHypothesis({ ...original, schemaVersion: 99 }), null);
});
