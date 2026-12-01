import type { Metadata } from "next";
import { Suspense } from "react";
import { cookies } from "next/headers";
import { connection } from "next/server";
import { AppSidebar } from "@/components/app-sidebar";
import type { AppTheme } from "@/components/theme-switcher";
import { SandboxBanner } from "@/components/sandbox-banner";
import { TopbarSiteScope } from "@/components/topbar-site-scope";
import { WorkContextBar } from "@/components/work-context-bar";
import { NextActionCenter } from "@/components/next-action-center";
import { GlobalSearch } from "@/components/global-search";
import { getAppMode } from "@/lib/app-mode";
import { getFxRatesSnapshot } from "@/lib/fx-rates";
import { getSiteOptions } from "@/lib/repository";
import { loadWorkContextSnapshot } from "@/lib/work-context";
import { resolvePersistedSiteScope } from "@/lib/site-scope";
import "./globals.css";

export const metadata: Metadata = {
  title: "AITrade · 跨境电商 AI 工作台",
  description: "从选品、成本模型、供应商定标到内容发布预检的可审计工作流。",
};

export default async function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  // PGlite is process-local and must not be opened by parallel build workers.
  await connection();
  // 先解析持久化站点 scope，再按站点加载顶部对象条，避免跨站点串数据
  const [options, mode, persistedScope, cookieStore] = await Promise.all([
    getSiteOptions(),
    getAppMode(),
    resolvePersistedSiteScope(),
    cookies(),
  ]);
  // 两项查询彼此独立；模式解析完成后再并行读取，避免每次导航串行等待两轮数据库查询。
  const [fxSnapshot, workContext] = await Promise.all([
    getFxRatesSnapshot({ mode }),
    loadWorkContextSnapshot({
      marketCode: persistedScope.marketCode,
      platformCode: persistedScope.platformCode,
      mode,
    }).catch(() => ({ contextItems: [], nextActions: [] })),
  ]);
  const initialTheme: AppTheme = cookieStore.get("aitrade_theme")?.value === "dark" ? "dark" : "light";
  const markets = options.markets.map(({ code, name, currency }) => ({ code, name, currency }));
  const platforms = options.platforms.map(({ code, name }) => ({ code, name }));

  // 浏览器扩展（如沉浸式翻译）会在 hydration 前往 <html> 注入 data-* 属性，
  // 造成与服务端 HTML 不一致的误报；仅抑制该元素的属性差异警告。
  return (
    <html
      lang="zh-CN"
      data-theme={initialTheme}
      suppressHydrationWarning
    >
      <body>
        <div className="app-shell" data-mode={mode}>
          <Suspense
            fallback={
              <aside className="sidebar">
                <div className="brand sidebar-brand">
                  <span className="brand-mark">A</span>
                  <span>
                    <strong>AITrade</strong>
                    <small>跨境实战工作台</small>
                  </span>
                </div>
              </aside>
            }
          >
            <AppSidebar mode={mode} initialTheme={initialTheme} />
          </Suspense>
          <div className="app-workspace">
            <SandboxBanner mode={mode} />
            <header className="topbar">
              <Suspense fallback={<div className="topbar-inner" />}>
                <TopbarSiteScope
                  markets={markets}
                  platforms={platforms}
                  defaultMarket={persistedScope.marketCode}
                  defaultPlatform={persistedScope.platformCode}
                  leftSlot={<WorkContextBar items={workContext.contextItems} />}
                  rightSlot={
                    <NextActionCenter
                      actions={workContext.nextActions}
                      scope={persistedScope}
                    />
                  }
                  fxSnapshot={fxSnapshot}
                  initialNowIso={new Date().toISOString()}
                />
              </Suspense>
            </header>
            <main>{children}</main>
            <Suspense fallback={null}>
              <GlobalSearch />
            </Suspense>
          </div>
        </div>
      </body>
    </html>
  );
}
