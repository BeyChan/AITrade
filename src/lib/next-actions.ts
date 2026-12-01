import type { CaseActionQueueItem } from "./case-stage.ts";
import type { AISourcingBatchSummary } from "./ai-sourcing-repo/types.ts";

export type NextActionEntityKind = "candidate" | "hypothesis" | "case" | "batch";

export type NextAction = {
  id: string;
  entity: {
    kind: NextActionEntityKind;
    id: string;
    title: string;
  };
  status: string;
  label: string;
  href: string;
  actionKind: "link" | "download" | "none";
  priority: number;
  blocker?: string | null;
};

export function appendSiteScopeToHref(
  href: string,
  scope: { marketCode: string; platformCode: string },
): string {
  const [pathAndQuery, hash] = href.split("#");
  const query = new URLSearchParams(pathAndQuery.split("?")[1] ?? "");
  query.set("market", scope.marketCode.toUpperCase());
  query.set("platform", scope.platformCode.toLowerCase());
  return `${pathAndQuery.split("?")[0]}?${query.toString()}${hash ? `#${hash}` : ""}`;
}

function caseNextAction(item: CaseActionQueueItem, scope?: { marketCode: string; platformCode: string }): NextAction {
  return {
    id: `case:${item.caseId}`,
    entity: { kind: "case", id: item.caseId, title: item.title },
    status: item.tradeGate === "NO-GO" ? "NO-GO" : item.stageName,
    label: item.actionLabel,
    href: scope ? appendSiteScopeToHref(item.href, scope) : item.href,
    actionKind: item.actionKind,
    priority: item.priority,
    blocker: item.blocker,
  };
}

function batchNextAction(
  batch: AISourcingBatchSummary,
  scope?: { marketCode: string; platformCode: string },
): NextAction | null {
  const fullyPromoted = batch.hypothesisCount > 0 && batch.promotedCount >= batch.hypothesisCount;
  if (fullyPromoted) return null;

  let status: string;
  let label: string;
  let tab: "overview" | "hypotheses" | "decision";
  let priority: number;

  if (batch.status === "failed") {
    status = "研究异常";
    label = "检查批次并继续验证";
    tab = "overview";
    priority = 0;
  } else if (batch.goCount > batch.promotedCount) {
    status = "GO 待立项";
    label = "核对门禁并确认是否立项";
    tab = "decision";
    priority = 1;
  } else if (batch.hypothesisCount === 0) {
    status = "待生成假设";
    label = "补充条件并生成选品假设";
    tab = "hypotheses";
    priority = 2;
  } else if (batch.selectedCount > 0) {
    status = "验证中";
    label = "补齐竞品与成本证据";
    tab = "hypotheses";
    priority = 2;
  } else {
    status = "待确认方向";
    label = "确认要验证的选品方向";
    tab = "hypotheses";
    priority = 3;
  }

  const baseHref = `/ai-sourcing/${encodeURIComponent(batch.id)}?tab=${tab}`;
  return {
    id: `batch:${batch.id}`,
    entity: { kind: "batch", id: batch.id, title: batch.category },
    status,
    label,
    href: scope ? appendSiteScopeToHref(baseHref, scope) : baseHref,
    actionKind: "link",
    priority,
    blocker: batch.providerError || null,
  };
}

export function buildNextActions(input: {
  caseQueue: CaseActionQueueItem[];
  batches: AISourcingBatchSummary[];
  scope?: { marketCode: string; platformCode: string };
}): NextAction[] {
  const byId = new Map<string, NextAction>();
  for (const item of input.caseQueue) {
    const action = caseNextAction(item, input.scope);
    byId.set(action.id, action);
  }
  for (const batch of input.batches) {
    const action = batchNextAction(batch, input.scope);
    if (action) byId.set(action.id, action);
  }
  return [...byId.values()].sort(
    (a, b) =>
      a.priority - b.priority ||
      a.entity.title.localeCompare(b.entity.title, "zh-CN") ||
      a.id.localeCompare(b.id),
  );
}
