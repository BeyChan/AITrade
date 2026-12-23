"use client";

import Link from "next/link";
import { useState } from "react";
import {
  DOMAIN_SKILL_CATEGORY_LABELS,
  type DomainSkillCategory,
  type DomainSkillDefinition,
} from "@/lib/domain-skills-types";

type Props = {
  initialSkills: DomainSkillDefinition[];
  initialIronRules: string;
  projectSkillsDir: string;
};

export function DomainSkillsManager({
  initialSkills,
  initialIronRules,
  projectSkillsDir,
}: Props) {
  const [skills, setSkills] = useState<DomainSkillDefinition[]>(initialSkills);
  const [selectedId, setSelectedId] = useState<string>(initialSkills[0]?.id ?? "listing-geo");
  const [ironRules, setIronRules] = useState<string>(initialIronRules);
  const [markdownDraft, setMarkdownDraft] = useState<string>(initialSkills[0]?.rawMarkdown ?? "");
  const [evolutionLesson, setEvolutionLesson] = useState<string>("");

  const [showImport, setShowImport] = useState<boolean>(false);
  const [importName, setImportName] = useState<string>("");
  const [importDomain, setImportDomain] = useState<DomainSkillCategory>("listing");
  const [importMarkdown, setImportMarkdown] = useState<string>("");

  const [busy, setBusy] = useState<boolean>(false);
  const [notice, setNotice] = useState<string>("");
  const [error, setError] = useState<string>("");

  const activeSkill = skills.find((s) => s.id === selectedId) ?? skills[0] ?? null;

  function selectSkill(skill: DomainSkillDefinition) {
    setSelectedId(skill.id);
    setMarkdownDraft(skill.rawMarkdown);
    setEvolutionLesson("");
    setShowImport(false);
    setError("");
    setNotice("");
  }

  async function handleSaveIronRules() {
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const resp = await fetch("/api/settings/skills", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "save_iron_rules", content: ironRules }),
      });
      const data = (await resp.json()) as { error?: string; ironRules?: string };
      if (!resp.ok || typeof data.ironRules !== "string") {
        throw new Error(data.error || "保存全局操盘铁律失败");
      }
      setIronRules(data.ironRules);
      setNotice(
        data.ironRules
          ? "已保存全局操盘铁律（.agents/rules/iron-rules.md），将在 Listing、竞品研判与全站 AI 操盘手自动生效。"
          : "已清空全局操盘铁律。",
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : "保存全局操盘铁律失败");
    } finally {
      setBusy(false);
    }
  }

  async function handleSaveActiveSkill() {
    if (!activeSkill) return;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const resp = await fetch("/api/settings/skills", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "save_skill",
          id: activeSkill.id,
          domain: activeSkill.domain,
          rawMarkdown: markdownDraft,
        }),
      });
      const data = (await resp.json()) as {
        error?: string;
        skill?: DomainSkillDefinition;
        skills?: DomainSkillDefinition[];
      };
      if (!resp.ok || !data.skill || !data.skills) {
        throw new Error(data.error || "保存业务 Skill 失败");
      }
      setSkills(data.skills);
      setSelectedId(data.skill.id);
      setMarkdownDraft(data.skill.rawMarkdown);
      setNotice(`已保存「${data.skill.name}」至 .agents/skills/${data.skill.id}/SKILL.md`);
    } catch (err) {
      setError(err instanceof Error ? err.message : "保存业务 Skill 失败");
    } finally {
      setBusy(false);
    }
  }

  async function handleImportSkill() {
    if (!importMarkdown.trim()) {
      setError("请粘贴或上传 SKILL.md 内容");
      return;
    }
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const resp = await fetch("/api/settings/skills", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "save_skill",
          name: importName.trim() || undefined,
          domain: importDomain,
          rawMarkdown: importMarkdown,
        }),
      });
      const data = (await resp.json()) as {
        error?: string;
        skill?: DomainSkillDefinition;
        skills?: DomainSkillDefinition[];
      };
      if (!resp.ok || !data.skill || !data.skills) {
        throw new Error(data.error || "导入业务 Skill 失败");
      }
      setSkills(data.skills);
      setSelectedId(data.skill.id);
      setMarkdownDraft(data.skill.rawMarkdown);
      setImportName("");
      setImportMarkdown("");
      setShowImport(false);
      setNotice(`已导入「${data.skill.name}」至 .agents/skills/${data.skill.id}/SKILL.md`);
    } catch (err) {
      setError(err instanceof Error ? err.message : "导入业务 Skill 失败");
    } finally {
      setBusy(false);
    }
  }

  async function handleAppendEvolution() {
    if (!activeSkill || !evolutionLesson.trim()) {
      setError("请填写要沉淀的经验或修正规则");
      return;
    }
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const resp = await fetch("/api/settings/skills", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "append_evolution",
          skillId: activeSkill.id,
          lesson: evolutionLesson.trim(),
        }),
      });
      const data = (await resp.json()) as {
        error?: string;
        skill?: DomainSkillDefinition;
        skills?: DomainSkillDefinition[];
      };
      if (!resp.ok || !data.skill || !data.skills) {
        throw new Error(data.error || "沉淀修正失败");
      }
      setSkills(data.skills);
      setSelectedId(data.skill.id);
      setMarkdownDraft(data.skill.rawMarkdown);
      setEvolutionLesson("");
      setNotice(`已追加修正至「${data.skill.name}」（共 ${data.skill.evolutionNotes.length} 条）`);
    } catch (err) {
      setError(err instanceof Error ? err.message : "沉淀修正失败");
    } finally {
      setBusy(false);
    }
  }

  async function handleDeleteOrReset() {
    if (!activeSkill || activeSkill.source !== "local") return;
    const msg = activeSkill.overridesBuiltin
      ? `确定恢复「${activeSkill.name}」为内置默认规范吗？`
      : `确定删除本地 Skill「${activeSkill.name}」吗？`;
    if (!window.confirm(msg)) return;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const resp = await fetch(`/api/settings/skills?id=${encodeURIComponent(activeSkill.id)}`, {
        method: "DELETE",
      });
      const data = (await resp.json()) as { error?: string; skills?: DomainSkillDefinition[] };
      if (!resp.ok || !data.skills) {
        throw new Error(data.error || "操作失败");
      }
      setSkills(data.skills);
      const next = data.skills.find((s) => s.id === activeSkill.id) ?? data.skills[0];
      if (next) {
        setSelectedId(next.id);
        setMarkdownDraft(next.rawMarkdown);
      }
      setNotice(
        activeSkill.overridesBuiltin
          ? `已恢复「${activeSkill.name}」为内置默认规范`
          : `已删除「${activeSkill.name}」`,
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : "操作失败");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="stack" style={{ gap: "18px" }}>
      {error ? (
        <div className="notice warn" style={{ marginBottom: 0 }}>
          <span className="badge badge-danger">ERROR</span>
          <span>{error}</span>
        </div>
      ) : null}
      {notice ? (
        <div className="notice" style={{ marginBottom: 0 }}>
          <span className="badge badge-success">DONE</span>
          <span>{notice}</span>
        </div>
      ) : null}

      <section className="panel" style={{ padding: "20px" }}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", gap: "12px", flexWrap: "wrap", marginBottom: "12px" }}>
          <div>
            <div className="eyebrow">GLOBAL IRON RULES · .agents/rules/iron-rules.md</div>
            <h2 style={{ margin: "2px 0 4px 0" }}>全局操盘铁律（全业务 Skill 自动注入）</h2>
            <p className="muted" style={{ margin: 0, fontSize: "13px" }}>
              记录定性经营红线、避坑原则与个人操盘偏好；数值型门槛（18% 净利、汇率、HHI）仍由系统确定性逻辑与数据库单独保证，不冲突。
            </p>
          </div>
          <div style={{ display: "flex", gap: "8px", flexWrap: "wrap" }}>
            <Link href="/studio" className="button secondary">
              前往视觉工坊管理生图 / 视频 Skill
            </Link>
            <button
              type="button"
              className="button primary"
              disabled={busy}
              onClick={handleSaveIronRules}
            >
              {busy ? "保存中..." : "保存全局铁律"}
            </button>
          </div>
        </div>
        <textarea
          rows={5}
          value={ironRules}
          onChange={(event) => setIronRules(event.target.value)}
          placeholder={"例：\n- 3L 以上容器与小家电必须在初筛阶段按彩盒体积重重算头程与 FBA 档位\n- 涉及食品接触/饮水品类的美站 Listing，严禁写 FDA Approved，并须核查 NSF/SDWA 误杀风险\n- 任何新品首单资金占用不高于个人现金流承受上限"}
          style={{ width: "100%", fontFamily: "var(--font-mono)", fontSize: "12px" }}
        />
      </section>

      <section className="panel" style={{ padding: "20px" }}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: "12px", flexWrap: "wrap", marginBottom: "14px" }}>
          <div>
            <div className="eyebrow">DOMAIN SKILLS · {projectSkillsDir}</div>
            <h2 style={{ margin: "2px 0 4px 0" }}>核心业务 Skill（硬契约锁代码 · 软策略热替换）</h2>
            <p className="muted" style={{ margin: 0, fontSize: "13px" }}>
              与生图 / 视频 Skill 共享项目级 <code>.agents/skills/</code> 目录，可被 Antigravity 等外部 Agent 同步识别；修改正文不会破坏 API 的 JSON 输出契约。
            </p>
          </div>
          <button
            type="button"
            className="button secondary"
            onClick={() => setShowImport((prev) => !prev)}
          >
            {showImport ? "关闭导入" : "+ 导入外部 SKILL.md"}
          </button>
        </div>

        {showImport ? (
          <div className="studio-custom-box" style={{ marginBottom: "16px" }}>
            <div style={{ display: "grid", gridTemplateColumns: "1fr 220px", gap: "10px" }}>
              <div className="field">
                <label htmlFor="domain-import-name">显示名称（可选）</label>
                <input
                  id="domain-import-name"
                  value={importName}
                  onChange={(e) => setImportName(e.target.value)}
                  placeholder="例：美站宠物家电反方风控官"
                />
              </div>
              <div className="field">
                <label htmlFor="domain-import-cat">适用业务域</label>
                <select
                  id="domain-import-cat"
                  value={importDomain}
                  onChange={(e) => setImportDomain(e.target.value as DomainSkillCategory)}
                >
                  <option value="listing">Listing 与反制文案</option>
                  <option value="competitor">竞品研报与红蓝风控</option>
                  <option value="copilot">全站 AI 操盘手</option>
                </select>
              </div>
            </div>
            <div className="field">
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: "4px" }}>
                <label htmlFor="domain-import-md" style={{ margin: 0 }}>标准 SKILL.md 内容 *</label>
                <label
                  htmlFor="domain-import-file"
                  className="button secondary"
                  style={{ minHeight: "26px", padding: "0 10px", fontSize: "12px", cursor: "pointer" }}
                >
                  选择 .md 文件
                </label>
                <input
                  id="domain-import-file"
                  type="file"
                  accept=".md,.markdown,text/markdown,text/plain"
                  style={{ display: "none" }}
                  onChange={async (e) => {
                    const file = e.target.files?.[0];
                    if (file) {
                      setImportMarkdown(await file.text());
                      if (!importName.trim()) {
                        const base = file.name.replace(/\.md$/i, "");
                        if (base && base.toLowerCase() !== "skill") setImportName(base);
                      }
                    }
                    e.target.value = "";
                  }}
                />
              </div>
              <textarea
                id="domain-import-md"
                rows={7}
                value={importMarkdown}
                onChange={(e) => setImportMarkdown(e.target.value)}
                placeholder="直接粘贴任意标准 SKILL.md 正文，保存至 .agents/skills/"
                style={{ fontFamily: "var(--font-mono)", fontSize: "12px" }}
              />
            </div>
            <div style={{ display: "flex", gap: "8px" }}>
              <button type="button" className="button primary" disabled={busy} onClick={handleImportSkill}>
                {busy ? "导入中..." : "导入到项目规范库"}
              </button>
              <button type="button" className="button secondary" onClick={() => setShowImport(false)}>
                取消
              </button>
            </div>
          </div>
        ) : null}

        <div style={{ display: "grid", gridTemplateColumns: "280px minmax(0, 1fr)", gap: "16px", alignItems: "start" }}>
          <div className="stack" style={{ gap: "8px" }}>
            {skills.map((skill) => {
              const isSelected = activeSkill?.id === skill.id;
              return (
                <button
                  key={skill.id}
                  type="button"
                  onClick={() => selectSkill(skill)}
                  style={{
                    textAlign: "left",
                    padding: "10px 12px",
                    borderRadius: "10px",
                    border: `1px solid ${isSelected ? "var(--green)" : "var(--line)"}`,
                    background: isSelected ? "var(--green-soft)" : "var(--surface-subtle)",
                    cursor: "pointer",
                  }}
                >
                  <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: "6px", marginBottom: "4px" }}>
                    <strong style={{ fontSize: "13px", color: "var(--ink)" }}>{skill.name}</strong>
                    <span className="badge badge-neutral" style={{ fontSize: "10px" }}>
                      {skill.overridesBuiltin ? "已覆盖" : skill.source === "builtin" ? "内置" : skill.scope === "user" ? "本机" : "项目"}
                    </span>
                  </div>
                  <div style={{ fontSize: "11px", color: "var(--muted)" }}>
                    {DOMAIN_SKILL_CATEGORY_LABELS[skill.domain]}
                    {skill.evolutionNotes.length > 0 ? ` · ${skill.evolutionNotes.length} 条修正` : ""}
                  </div>
                </button>
              );
            })}
          </div>

          {activeSkill ? (
            <div className="stack" style={{ gap: "12px" }}>
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: "10px", flexWrap: "wrap" }}>
                <div>
                  <strong style={{ fontSize: "15px", color: "var(--ink)" }}>{activeSkill.name}</strong>
                  <span className="mono" style={{ marginLeft: "8px", fontSize: "12px", color: "var(--muted)" }}>
                    {activeSkill.id}
                  </span>
                  <p className="muted" style={{ margin: "2px 0 0 0", fontSize: "12px" }}>{activeSkill.description}</p>
                </div>
                <div style={{ display: "flex", gap: "8px" }}>
                  {activeSkill.source === "local" ? (
                    <button type="button" className="button secondary" disabled={busy} onClick={handleDeleteOrReset}>
                      {activeSkill.overridesBuiltin ? "恢复内置默认" : "删除 Skill"}
                    </button>
                  ) : null}
                  <button type="button" className="button primary" disabled={busy} onClick={handleSaveActiveSkill}>
                    {busy ? "保存中..." : "保存 SKILL.md"}
                  </button>
                </div>
              </div>

              <textarea
                rows={12}
                value={markdownDraft}
                onChange={(e) => setMarkdownDraft(e.target.value)}
                style={{ width: "100%", fontFamily: "var(--font-mono)", fontSize: "12px" }}
              />

              <div
                style={{
                  border: "1px solid var(--line)",
                  borderRadius: "10px",
                  padding: "12px",
                  background: "var(--surface-subtle)",
                }}
              >
                <div style={{ fontSize: "12px", fontWeight: 700, color: "var(--ink)", marginBottom: "6px" }}>
                  快速沉淀一条迭代修正（追加至「## 迭代修正」）
                </div>
                <div style={{ display: "flex", gap: "8px" }}>
                  <input
                    value={evolutionLesson}
                    onChange={(e) => setEvolutionLesson(e.target.value)}
                    placeholder="例：宠物饮水类目必须优先排查 NSF/SDWA 饮水设备机器人误杀与水泵 48h 噪音退货风险"
                    style={{ flex: 1 }}
                    maxLength={500}
                  />
                  <button
                    type="button"
                    className="button secondary"
                    disabled={busy || !evolutionLesson.trim()}
                    onClick={handleAppendEvolution}
                  >
                    追加沉淀
                  </button>
                </div>
              </div>
            </div>
          ) : null}
        </div>
      </section>
    </div>
  );
}
