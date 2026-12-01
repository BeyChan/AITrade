import Link from "next/link";
import { appendSiteScopeToHref, type NextAction } from "@/lib/next-actions";

const ENTITY_LABELS: Record<NextAction["entity"]["kind"], string> = {
  candidate: "候选",
  hypothesis: "假设",
  case: "案卷",
  batch: "研究",
};

export function NextActionCenter({
  actions,
  scope,
}: {
  actions: NextAction[];
  scope: { marketCode: string; platformCode: string };
}) {
  const blockedCount = actions.filter((action) => action.blocker).length;
  const emptyHref = appendSiteScopeToHref("/discover", scope);

  return (
    <details className="next-action-center" data-testid="next-action-center">
      <summary aria-label={`下一步行动中心，${actions.length} 项待办`}>
        <span className="next-action-center-label">下一步</span>
        <span className="next-action-center-count" aria-label={`${actions.length} 项待办`}>
          {actions.length}
        </span>
        {blockedCount > 0 ? (
          <span className="next-action-center-blocked">{blockedCount} 阻塞</span>
        ) : null}
        <span className="next-action-center-chevron" aria-hidden="true">▾</span>
      </summary>
      <div className="next-action-center-popover">
        <div className="next-action-center-header">
          <div>
            <strong>全局下一步</strong>
            <span>已按风险、门禁与业务阶段排序</span>
          </div>
          <span className="next-action-center-total">{actions.length} 项</span>
        </div>
        {actions.length > 0 ? (
          <ul className="next-action-center-list">
            {actions.map((action, index) => (
              <li key={action.id} className={index === 0 ? "is-first" : undefined}>
                <Link href={action.href}>
                  <span className="next-action-order">{index + 1}</span>
                  <span className="next-action-body">
                    <span className="next-action-title">
                      <span className="next-action-kind">{ENTITY_LABELS[action.entity.kind]}</span>
                      {action.entity.title}
                    </span>
                    <span className="next-action-label">{action.label}</span>
                    {action.blocker ? (
                      <span className="next-action-blocker">{action.blocker}</span>
                    ) : null}
                  </span>
                  <span className="next-action-arrow" aria-hidden="true">→</span>
                </Link>
              </li>
            ))}
          </ul>
        ) : (
          <div className="next-action-center-empty">
            <strong>当前站点没有待推进事项</strong>
            <span>GO、内容终审与最终发布仍保留人工确认。</span>
            <Link href={emptyHref} className="button secondary fx-btn-sm">开始一轮选品</Link>
          </div>
        )}
      </div>
    </details>
  );
}
