import assert from "node:assert/strict";
import test from "node:test";
import type { AISourcingBatchSummary } from "./ai-sourcing-repo/types.ts";
import { deriveCaseActionQueue, type CaseActionQueueSource } from "./case-stage.ts";
import { appendSiteScopeToHref, buildNextActions } from "./next-actions.ts";

function batch(overrides: Partial<AISourcingBatchSummary> = {}): AISourcingBatchSummary {
  return {
    id: "batch-1",
    briefId: "brief-1",
    marketCode: "US",
    marketName: "美国",
    platformCode: "amazon",
    platformName: "Amazon",
    category: "厨房收纳",
    brief: "寻找可差异化的收纳机会",
    currency: "USD",
    fxRateToUsd: 1,
    fxSourceUrl: null,
    provider: "deterministic",
    model: "template",
    status: "completed",
    createdAt: "2026-11-28T00:00:00.000Z",
    hypothesisCount: 5,
    selectedCount: 2,
    goCount: 0,
    promotedCount: 0,
    templateFallback: true,
    providerError: null,
    ...overrides,
  };
}

test("NO-GO 案卷优先，已完成交付与已全部立项的批次不进入待办", () => {
  const cases: CaseActionQueueSource[] = [
    { caseId: "no-go", title: "亏本机会", status: "approved", recommendation: "NO-GO" },
    { caseId: "quote", title: "待报价商品", status: "researching", quoteCount: 1 },
    {
      caseId: "done",
      title: "已完成商品",
      status: "approved",
      hasApprovedContent: true,
      hasFlatFileExported: true,
      hasMediaPackExported: true,
    },
    { caseId: "archived", title: "已归档商品", status: "archived" },
  ];
  const actions = buildNextActions({
    caseQueue: deriveCaseActionQueue(cases),
    batches: [batch({ hypothesisCount: 2, promotedCount: 2, goCount: 2 })],
  });

  assert.deepEqual(actions.map((item) => item.id), ["case:no-go", "case:quote"]);
  assert.equal(actions[0].status, "NO-GO");
  assert.equal(actions[0].priority, 0);
});

test("研究批次按异常、GO 立项、无假设、验证中、待确认方向生成唯一下一步", () => {
  const actions = buildNextActions({
    caseQueue: [],
    batches: [
      batch({ id: "direction", category: "待确认", selectedCount: 0 }),
      batch({ id: "validating", category: "验证中", selectedCount: 2 }),
      batch({ id: "empty", category: "空批次", hypothesisCount: 0, selectedCount: 0 }),
      batch({ id: "go", category: "已通过门禁", selectedCount: 3, goCount: 2 }),
      batch({ id: "failed", category: "异常批次", status: "failed", providerError: "模型超时" }),
    ],
  });

  assert.deepEqual(actions.map((item) => item.entity.id), ["failed", "go", "empty", "validating", "direction"]);
  assert.match(actions[1].href, /\/ai-sourcing\/go\?tab=decision$/);
  assert.match(actions[2].href, /\/ai-sourcing\/empty\?tab=hypotheses$/);
  assert.equal(actions[0].blocker, "模型超时");
});

test("重复对象只保留一条行动，深链保留原查询、锚点与站点上下文", () => {
  const cases = deriveCaseActionQueue([
    { caseId: "case-1", title: "同一商品", status: "researching" },
  ]);
  const actions = buildNextActions({
    caseQueue: [...cases, ...cases],
    batches: [batch({ id: "batch-1" }), batch({ id: "batch-1" })],
    scope: { marketCode: "us", platformCode: "Amazon" },
  });

  assert.equal(actions.length, 2);
  assert.equal(new Set(actions.map((item) => item.id)).size, 2);
  assert.ok(actions.every((item) => item.href.includes("market=US")));
  assert.ok(actions.every((item) => item.href.includes("platform=amazon")));
  assert.equal(
    appendSiteScopeToHref("/cases/demo/content?preview=1#launch-ready", { marketCode: "US", platformCode: "amazon" }),
    "/cases/demo/content?preview=1&market=US&platform=amazon#launch-ready",
  );
});
