import type { AISourcingHypothesisDetail } from "@/lib/ai-sourcing-repository";
import type { StructuredEvidenceType } from "@/lib/structured-hypothesis";
import { shortDate } from "@/lib/format";
import { evidenceTypeLabel } from "./helpers";

const proposalLabels = {
  draft: "待人工决定",
  accepted_for_validation: "已接受验证",
  rejected: "已拒绝",
} as const;

export function StructuredHypothesisPanel({ hypothesis }: { hypothesis: AISourcingHypothesisDetail }) {
  const structured = hypothesis.structuredHypothesis;
  if (!structured) return null;

  const completedTasks = new Set(
    hypothesis.tasks.filter((task) => task.status === "done").map((task) => task.taskType),
  );
  const evidenceCounts: Record<StructuredEvidenceType, number> = {
    competitor_scan: hypothesis.counts.verifiedCompetitors ?? hypothesis.counts.competitors,
    review_research: hypothesis.counts.reviewSamples,
    supplier_shortlist: hypothesis.counts.suppliers,
    rfq_draft: completedTasks.has("rfq_draft") ? 1 : 0,
    quote_collection: hypothesis.counts.quotes,
    sample_order: completedTasks.has("sample_order") ? 2 : 0,
    patent_check: completedTasks.has("patent_check") ? 1 : 0,
    logistics_check: completedTasks.has("logistics_check") ? 1 : 0,
  };
  const linkedEvidence = new Map(hypothesis.evidence.map((item) => [item.id, item]));
  const observedEvidenceIds = new Set([
    ...hypothesis.evidence.map((item) => item.id),
    ...structured.evidenceLinks.map((link) => link.evidenceId),
  ]);

  return (
    <details className="structured-hypothesis-panel">
      <summary>
        <span>
          <strong>AI 假设与证据计划</strong>
          <small>机会分只安排研究顺序，不代表已验证需求或可以 GO</small>
        </span>
        <span className="button-row">
          <span className="badge badge-neutral">研究优先级 #{structured.priorityExplanation.rank}</span>
          <span className={`badge ${structured.humanProposal.status === "accepted_for_validation" ? "badge-success" : structured.humanProposal.status === "rejected" ? "badge-danger" : "badge-neutral"}`}>
            {proposalLabels[structured.humanProposal.status]}
          </span>
        </span>
      </summary>
      <div className="structured-hypothesis-content">
        <section aria-labelledby={`assumptions-${hypothesis.id}`}>
          <div className="structured-section-heading">
            <div>
              <span className="eyebrow">可证伪假设</span>
              <h3 id={`assumptions-${hypothesis.id}`}>哪些判断需要被真实证据推翻</h3>
            </div>
            <span className="info-pill">{structured.assumptions.length} 条 · 均待验证</span>
          </div>
          <div className="structured-assumption-grid">
            {structured.assumptions.map((assumption) => (
              <article className="structured-assumption-card" key={assumption.id}>
                <div>
                  <span className="badge badge-neutral">{assumption.kind}</span>
                  <span className="badge badge-neutral">待验证</span>
                </div>
                <strong>{assumption.statement}</strong>
                <p><b>证伪方法：</b>{assumption.falsificationTest}</p>
                <small>{assumption.evidenceIds.length > 0 ? `已关联 ${assumption.evidenceIds.length} 条内部证据，仍需人工判断是否成立。` : "尚未关联证据"}</small>
              </article>
            ))}
          </div>
        </section>

        <section aria-labelledby={`requirements-${hypothesis.id}`}>
          <div className="structured-section-heading">
            <div>
              <span className="eyebrow">证据采集清单</span>
              <h3 id={`requirements-${hypothesis.id}`}>达到最低数量后仍需人工核验</h3>
            </div>
            <span className="info-pill">确定性最低门槛</span>
          </div>
          <div className="structured-requirement-list">
            {structured.evidenceRequirements.map((requirement) => {
              const current = evidenceCounts[requirement.evidenceType];
              const complete = current >= requirement.minimumCount;
              return (
                <article className="structured-requirement" key={requirement.id}>
                  <div className="structured-requirement-title">
                    <strong>{requirement.label}</strong>
                    <span className={`badge ${complete ? "badge-success" : "badge-neutral"}`}>{current} / {requirement.minimumCount}</span>
                  </div>
                  <div className="structured-progress" aria-label={`${requirement.label}证据进度`}>
                    <span style={{ width: `${Math.min(100, (current / requirement.minimumCount) * 100)}%` }} />
                  </div>
                  <p>{requirement.sourceGuidance}</p>
                </article>
              );
            })}
          </div>
        </section>

        <section aria-labelledby={`priority-${hypothesis.id}`}>
          <div className="structured-section-heading">
            <div>
              <span className="eyebrow">机会分解释</span>
              <h3 id={`priority-${hypothesis.id}`}>{structured.priorityExplanation.score} 分 · 第 {structured.priorityExplanation.rank} 研究顺位</h3>
            </div>
            <span className="badge badge-neutral">确定性公式</span>
          </div>
          <p className="structured-rationale">{structured.priorityExplanation.rationale}</p>
          <div className="structured-factor-grid">
            {structured.priorityExplanation.factors.map((factor) => (
              <div className="structured-factor" key={factor.key}>
                <span>{factor.label}</span>
                <strong>{factor.points > 0 ? "+" : ""}{factor.points}</strong>
                <small>{factor.detail}</small>
              </div>
            ))}
          </div>
          <p className="help structured-caveat">{structured.priorityExplanation.caveat}</p>
        </section>

        <section aria-labelledby={`proposal-${hypothesis.id}`}>
          <div className="structured-section-heading">
            <div>
              <span className="eyebrow">人工提案</span>
              <h3 id={`proposal-${hypothesis.id}`}>{structured.humanProposal.summary}</h3>
            </div>
            <span className="info-pill">
              {structured.humanProposal.reviewedAt ? `${structured.humanProposal.reviewedBy ?? "人工"} · ${shortDate(structured.humanProposal.reviewedAt)}` : "尚未审核"}
            </span>
          </div>
          {structured.generation.synthetic ? <p className="notice">当前为模板生成的待核实提案，不得视为真实市场证据。</p> : null}
        </section>

        {observedEvidenceIds.size > 0 ? (
          <details className="structured-evidence-links">
            <summary>已关联或已录入证据（{observedEvidenceIds.size} 条）</summary>
            <div className="evidence-list">
              {[...observedEvidenceIds].slice(0, 12).map((id) => {
                const evidence = linkedEvidence.get(id);
                if (!evidence) return <p className="muted" key={id}>证据记录 {id} 当前不可见，请在工作台重新核验来源。</p>;
                return (
                  <div className="evidence-item" key={id}>
                    <div><strong>{evidence.title}</strong><span className="badge badge-neutral">{evidenceTypeLabel(evidence.evidenceType)}</span></div>
                    <p>{evidence.summary}</p>
                    <small>{shortDate(evidence.observedAt)} · <a href={evidence.sourceUrl} target="_blank" rel="noreferrer">查看来源</a></small>
                  </div>
                );
              })}
            </div>
          </details>
        ) : null}
      </div>
    </details>
  );
}
