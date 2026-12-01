export const STRUCTURED_HYPOTHESIS_SCHEMA_VERSION = 1 as const;

export type StructuredAssumptionKind = "user" | "pain" | "product" | "economics" | "market";

export type StructuredAssumption = {
  id: string;
  kind: StructuredAssumptionKind;
  statement: string;
  falsificationTest: string;
  status: "unverified" | "supported" | "contradicted";
  evidenceIds: string[];
};

export type StructuredEvidenceType =
  | "competitor_scan"
  | "review_research"
  | "supplier_shortlist"
  | "rfq_draft"
  | "quote_collection"
  | "sample_order"
  | "patent_check"
  | "logistics_check";

export type StructuredEvidenceRequirement = {
  id: string;
  evidenceType: StructuredEvidenceType;
  label: string;
  minimumCount: number;
  required: true;
  sourceGuidance: string;
};

export type StructuredEvidenceLink = {
  requirementId: string;
  evidenceId: string;
  relation: "supports" | "contradicts" | "related";
};

export type StructuredPriorityFactor = {
  key: "base" | "margin" | "price" | "budget" | "simplicity" | "risk";
  label: string;
  points: number;
  maxPoints: number;
  detail: string;
};

export type StructuredHypothesis = {
  schemaVersion: typeof STRUCTURED_HYPOTHESIS_SCHEMA_VERSION;
  generation: {
    provider: string;
    model: string;
    generatedAt: string;
    synthetic: boolean;
  };
  assumptions: StructuredAssumption[];
  evidenceRequirements: StructuredEvidenceRequirement[];
  evidenceLinks: StructuredEvidenceLink[];
  priorityExplanation: {
    score: number;
    rank: number;
    computedBy: "deterministic";
    evidenceStatus: "unverified";
    rationale: string;
    factors: StructuredPriorityFactor[];
    caveat: string;
  };
  humanProposal: {
    status: "draft" | "accepted_for_validation" | "rejected";
    summary: string;
    createdAt: string;
    reviewedAt: string | null;
    reviewedBy: string | null;
  };
};

export type StructuredHypothesisDraft = {
  assumptions?: unknown;
  evidenceRequirements?: unknown;
  priorityRationale?: unknown;
};

export type StructuredHypothesisSource = StructuredHypothesisDraft & {
  concept: string;
  targetUser: string;
  painPoint: string;
  differentiator: string;
  expectedMarginRate: number;
  recommendedPriceCents: number;
  firstOrderBudgetCents: number;
  mainRisks: string[];
};

type EvidenceMinimums = {
  competitors: number;
  reviews: number;
  suppliers: number;
  quotes: number;
};

const EVIDENCE_META: Record<StructuredEvidenceType, { label: string; sourceGuidance: string }> = {
  competitor_scan: {
    label: "真实竞品快照",
    sourceGuidance: "人工打开目标站点商品页，记录链接、价格、评分、评论数与观察时间；合成样本不计入。",
  },
  review_research: {
    label: "差评样本",
    sourceGuidance: "记录可追溯的评论来源、原文摘录、主题和样本数，不把模型概括当作真实评论。",
  },
  supplier_shortlist: {
    label: "供应商短名单",
    sourceGuidance: "核验工厂链接、主营类目、起订量、认证和观察时间，人工确认后再入短名单。",
  },
  rfq_draft: {
    label: "人工确认询盘",
    sourceGuidance: "只生成内部 RFQ 草稿，由人工复制或发送，系统不自动联系供应商。",
  },
  quote_collection: {
    label: "真实工厂报价",
    sourceGuidance: "记录采购价、运费、关税、MOQ、交期、样品费、报价链接和有效期。",
  },
  sample_order: {
    label: "样品测试",
    sourceGuidance: "按统一测试表检查结构、耐用性、清洁、包装和使用说明，并人工录入样品评分。",
  },
  patent_check: {
    label: "专利与合规初筛",
    sourceGuidance: "由人工检索目标国家专利、商标和平台合规要求，AI 不提供法律结论。",
  },
  logistics_check: {
    label: "包装与物流核验",
    sourceGuidance: "测量真实包装尺寸和重量，确认体积重、关税、平台限制与退货处理。",
  },
};

export function defaultEvidenceRequirements(minimums: EvidenceMinimums): StructuredEvidenceRequirement[] {
  const counts: Record<StructuredEvidenceType, number> = {
    competitor_scan: minimums.competitors,
    review_research: minimums.reviews,
    supplier_shortlist: minimums.suppliers,
    rfq_draft: 1,
    quote_collection: minimums.quotes,
    sample_order: 2,
    patent_check: 1,
    logistics_check: 1,
  };
  return (Object.keys(EVIDENCE_META) as StructuredEvidenceType[]).map((evidenceType) => ({
    id: `requirement-${evidenceType}`,
    evidenceType,
    label: EVIDENCE_META[evidenceType].label,
    minimumCount: counts[evidenceType],
    required: true,
    sourceGuidance: EVIDENCE_META[evidenceType].sourceGuidance,
  }));
}

function record(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

function text(value: unknown, max: number): string {
  return typeof value === "string" ? value.trim().slice(0, max) : "";
}

function positiveInteger(value: unknown, fallback: number): number {
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed >= 1 ? Math.min(100_000, Math.round(parsed)) : fallback;
}

function normalizeAssumptions(source: StructuredHypothesisSource): StructuredAssumption[] {
  const fallback: StructuredAssumption[] = [
    {
      id: "assumption-user",
      kind: "user",
      statement: source.targetUser,
      falsificationTest: "访谈或评论样本是否确认该用户群体会购买或使用？",
      status: "unverified",
      evidenceIds: [],
    },
    {
      id: "assumption-pain",
      kind: "pain",
      statement: source.painPoint,
      falsificationTest: "真实差评与使用观察是否反复出现该痛点，且现有方案未解决？",
      status: "unverified",
      evidenceIds: [],
    },
    {
      id: "assumption-product",
      kind: "product",
      statement: source.differentiator,
      falsificationTest: "竞品与样品测试是否证明该差异化可感知、可实现且不增加不可接受成本？",
      status: "unverified",
      evidenceIds: [],
    },
    {
      id: "assumption-economics",
      kind: "economics",
      statement: `建议售价与首单预算能在目标站点形成可接受利润，预计净利率 ${(source.expectedMarginRate * 100).toFixed(1)}%。`,
      falsificationTest: "使用已确认的最新成本核算单和真实报价复算，检查净利与压测情景。",
      status: "unverified",
      evidenceIds: [],
    },
  ];
  if (!Array.isArray(source.assumptions)) return fallback;

  const normalized = source.assumptions.slice(0, 8).flatMap((item, index) => {
    const row = record(item);
    const statement = text(row.statement, 500);
    if (!statement) return [];
    const rawKind = text(row.kind, 20);
    const kind: StructuredAssumptionKind = ["user", "pain", "product", "economics", "market"].includes(rawKind)
      ? rawKind as StructuredAssumptionKind
      : "market";
    return [{
      id: `assumption-${index + 1}`,
      kind,
      statement,
      falsificationTest: text(row.falsificationTest, 500) || "补充一个可观察、可推翻该假设的验证方法。",
      status: "unverified" as const,
      evidenceIds: [],
    }];
  });
  return normalized.length > 0 ? normalized : fallback;
}

function normalizeEvidenceRequirements(
  source: StructuredHypothesisSource,
  minimums: EvidenceMinimums,
): StructuredEvidenceRequirement[] {
  const defaults = defaultEvidenceRequirements(minimums);
  if (!Array.isArray(source.evidenceRequirements)) return defaults;
  const provided = new Map<string, Record<string, unknown>>();
  for (const item of source.evidenceRequirements.slice(0, 20)) {
    const row = record(item);
    const evidenceType = text(row.evidenceType ?? row.type, 40) as StructuredEvidenceType;
    if (evidenceType in EVIDENCE_META) provided.set(evidenceType, row);
  }
  return defaults.map((requirement) => {
    const row = provided.get(requirement.evidenceType);
    return {
      ...requirement,
      label: text(row?.label, 80) || requirement.label,
      minimumCount: Math.max(requirement.minimumCount, positiveInteger(row?.minimumCount ?? row?.targetCount, requirement.minimumCount)),
      required: true,
      sourceGuidance: text(row?.sourceGuidance, 500) || requirement.sourceGuidance,
    };
  });
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function roundPoint(value: number): number {
  return Math.round(value * 10) / 10;
}

export function explainResearchPriority(input: {
  hypothesis: Pick<StructuredHypothesisSource, "expectedMarginRate" | "recommendedPriceCents" | "firstOrderBudgetCents" | "mainRisks">;
  category: string;
  currency?: string;
  fxRateToUsd?: number | null;
}): { score: number; factors: StructuredPriorityFactor[] } {
  const fx = input.currency && input.currency !== "USD" && Number(input.fxRateToUsd) > 0
    ? Number(input.fxRateToUsd)
    : 1;
  const priceUsdCents = input.hypothesis.recommendedPriceCents / fx;
  const budgetUsdCents = input.hypothesis.firstOrderBudgetCents / fx;
  const marginPoints = clamp(input.hypothesis.expectedMarginRate / 0.3, 0, 1) * 28;
  const pricePoints = clamp(priceUsdCents / 4000, 0, 1) * 16;
  const budgetPoints = clamp(1 - budgetUsdCents / 250_000, 0, 1) * 18;
  const simpleCategory = /宠物|家居|办公|厨房|服饰|美妆/.test(input.category);
  const simplicityPoints = simpleCategory ? 18 : 12;
  const riskPoints = -clamp(input.hypothesis.mainRisks.length * 2.5, 0, 12);
  const factors: StructuredPriorityFactor[] = [
    { key: "base", label: "研究起点", points: 48, maxPoints: 48, detail: "所有候选从同一研究起点出发，不代表市场成功率。" },
    { key: "margin", label: "假设利润空间", points: roundPoint(marginPoints), maxPoints: 28, detail: `模型预计净利率 ${(input.hypothesis.expectedMarginRate * 100).toFixed(1)}%，须由确认核算单复算。` },
    { key: "price", label: "假设售价", points: roundPoint(pricePoints), maxPoints: 16, detail: `按记录的汇率折算约 ${(priceUsdCents / 100).toFixed(2)} USD，不是竞品成交价。` },
    { key: "budget", label: "首单预算", points: roundPoint(budgetPoints), maxPoints: 18, detail: `预算越低，研究现金占用分越高；折算约 ${(budgetUsdCents / 100).toFixed(2)} USD。` },
    { key: "simplicity", label: "品类可验证性", points: simplicityPoints, maxPoints: 18, detail: simpleCategory ? "该品类可拆成较具体的使用与采购验证项。" : "该品类需要额外补充场景与供应链验证。" },
    { key: "risk", label: "风险扣分", points: roundPoint(riskPoints), maxPoints: 0, detail: `识别到 ${input.hypothesis.mainRisks.length} 项假设风险，每项扣 2.5 分，最多扣 12 分。` },
  ];
  return {
    score: Math.round(clamp(48 + marginPoints + pricePoints + budgetPoints + simplicityPoints + riskPoints, 0, 100)),
    factors,
  };
}

export function buildStructuredHypothesis(input: {
  source: StructuredHypothesisSource;
  category: string;
  context: { currency: string; fxRateToUsd: number | null };
  priorityScore: number;
  rank: number;
  generation: { provider: string; model: string; generatedAt: string };
  evidenceMinimums: EvidenceMinimums;
}): StructuredHypothesis {
  const explanation = explainResearchPriority({
    hypothesis: input.source,
    category: input.category,
    currency: input.context.currency,
    fxRateToUsd: input.context.fxRateToUsd,
  });
  const generatedAt = new Date(input.generation.generatedAt).toISOString();
  return {
    schemaVersion: STRUCTURED_HYPOTHESIS_SCHEMA_VERSION,
    generation: {
      provider: input.generation.provider.slice(0, 80),
      model: input.generation.model.slice(0, 120),
      generatedAt,
      synthetic: input.generation.provider === "template",
    },
    assumptions: normalizeAssumptions(input.source),
    evidenceRequirements: normalizeEvidenceRequirements(input.source, input.evidenceMinimums),
    evidenceLinks: [],
    priorityExplanation: {
      score: input.priorityScore,
      rank: input.rank,
      computedBy: "deterministic",
      evidenceStatus: "unverified",
      rationale: text(input.source.priorityRationale, 800) || "当前分数只用于安排人工验证顺序，不能替代竞品、报价、核算单与门禁结论。",
      factors: explanation.factors,
      caveat: "机会分由确定性公式计算；模型解释仅用于理解假设，不得覆盖证据、汇率、成本、门禁或最终决策。",
    },
    humanProposal: {
      status: "draft",
      summary: `${input.source.concept}：${input.source.differentiator}`.slice(0, 800),
      createdAt: generatedAt,
      reviewedAt: null,
      reviewedBy: null,
    },
  };
}

export function withStructuredHypothesisProposalStatus(
  value: unknown,
  status: StructuredHypothesis["humanProposal"]["status"],
  actor: string,
  reviewedAt = new Date().toISOString(),
): StructuredHypothesis | null {
  const normalized = normalizeStoredStructuredHypothesis(value);
  if (!normalized) return null;
  return {
    ...normalized,
    humanProposal: {
      ...normalized.humanProposal,
      status,
      reviewedAt,
      reviewedBy: actor,
    },
  };
}

export function normalizeStoredStructuredHypothesis(value: unknown): StructuredHypothesis | null {
  const row = record(value);
  if (Number(row.schemaVersion) !== STRUCTURED_HYPOTHESIS_SCHEMA_VERSION) return null;
  const generation = record(row.generation);
  const priority = record(row.priorityExplanation);
  const proposal = record(row.humanProposal);
  const generatedAt = new Date(String(generation.generatedAt ?? ""));
  if (Number.isNaN(generatedAt.getTime())) return null;
  const status = proposal.status === "accepted_for_validation" || proposal.status === "rejected"
    ? proposal.status
    : "draft";
  return {
    schemaVersion: STRUCTURED_HYPOTHESIS_SCHEMA_VERSION,
    generation: {
      provider: text(generation.provider, 80),
      model: text(generation.model, 120),
      generatedAt: generatedAt.toISOString(),
      synthetic: generation.synthetic === true,
    },
    assumptions: Array.isArray(row.assumptions)
      ? row.assumptions.flatMap((item, index) => {
          const assumption = record(item);
          const statement = text(assumption.statement, 500);
          if (!statement) return [];
          return [{
            id: text(assumption.id, 80) || `assumption-${index + 1}`,
            kind: ["user", "pain", "product", "economics", "market"].includes(text(assumption.kind, 20))
              ? text(assumption.kind, 20) as StructuredAssumptionKind
              : "market",
            statement,
            falsificationTest: text(assumption.falsificationTest, 500),
            status: "unverified" as const,
            evidenceIds: Array.isArray(assumption.evidenceIds)
              ? [...new Set(assumption.evidenceIds.map((id) => text(id, 100)).filter(Boolean))].slice(0, 20)
              : [],
          }];
        })
      : [],
    evidenceRequirements: Array.isArray(row.evidenceRequirements)
      ? row.evidenceRequirements.flatMap((item, index) => {
          const requirement = record(item);
          const evidenceType = text(requirement.evidenceType, 40) as StructuredEvidenceType;
          if (!(evidenceType in EVIDENCE_META)) return [];
          return [{
            id: text(requirement.id, 80) || `requirement-${index + 1}`,
            evidenceType,
            label: text(requirement.label, 80) || EVIDENCE_META[evidenceType].label,
            minimumCount: positiveInteger(requirement.minimumCount, 1),
            required: true as const,
            sourceGuidance: text(requirement.sourceGuidance, 500),
          }];
        })
      : [],
    evidenceLinks: Array.isArray(row.evidenceLinks)
      ? row.evidenceLinks.flatMap((item) => {
          const link = record(item);
          const requirementId = text(link.requirementId, 100);
          const evidenceId = text(link.evidenceId, 100);
          const relation = text(link.relation, 20);
          if (!requirementId || !evidenceId || !["supports", "contradicts", "related"].includes(relation)) return [];
          return [{ requirementId, evidenceId, relation: relation as StructuredEvidenceLink["relation"] }];
        }).slice(0, 100)
      : [],
    priorityExplanation: {
      score: clamp(Number(priority.score) || 0, 0, 100),
      rank: Math.max(1, Math.round(Number(priority.rank) || 1)),
      computedBy: "deterministic",
      evidenceStatus: "unverified",
      rationale: text(priority.rationale, 800),
      factors: Array.isArray(priority.factors)
        ? priority.factors.flatMap((item) => {
            const factor = record(item);
            const key = text(factor.key, 20) as StructuredPriorityFactor["key"];
            if (!["base", "margin", "price", "budget", "simplicity", "risk"].includes(key)) return [];
            return [{
              key,
              label: text(factor.label, 80),
              points: Number(factor.points) || 0,
              maxPoints: Number(factor.maxPoints) || 0,
              detail: text(factor.detail, 500),
            }];
          })
        : [],
      caveat: text(priority.caveat, 500),
    },
    humanProposal: {
      status,
      summary: text(proposal.summary, 800),
      createdAt: generatedAt.toISOString(),
      reviewedAt: typeof proposal.reviewedAt === "string" ? proposal.reviewedAt : null,
      reviewedBy: text(proposal.reviewedBy, 80) || null,
    },
  };
}
