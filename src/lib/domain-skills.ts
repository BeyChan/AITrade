import { createHash } from "node:crypto";
import { mkdir, readdir, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import {
  DOMAIN_SKILL_CATEGORY_LABELS,
  isDomainSkillCategory,
  type DomainSkillCategory,
  type DomainSkillDefinition,
  type DomainSkillScope,
} from "./domain-skills-types.ts";

export {
  DOMAIN_SKILL_CATEGORY_LABELS,
  isDomainSkillCategory,
  type DomainSkillCategory,
  type DomainSkillDefinition,
  type DomainSkillScope,
};

const MAX_SKILL_MARKDOWN_CHARS = 16_000;
const MAX_IRON_RULES_CHARS = 12_000;
const SKILL_ID_REGEX = /^[a-z0-9][a-z0-9-]{0,63}$/;
const EVOLUTION_HEADING_REGEX = /^(?:迭代修正|进化沉淀规则|evolution(?:\s+log|\s+rules)?|lessons?\s+learned)$/i;

type BuiltinDomainSeed = {
  id: string;
  name: string;
  description: string;
  domain: DomainSkillCategory;
  bodyMarkdown: string;
};

const BUILTIN_DOMAIN_SEEDS: readonly BuiltinDomainSeed[] = [
  {
    id: "listing-geo",
    name: "Listing 与反制文案规范",
    description: "驱动商品定义填写、目标站点 Listing 草稿生成与竞品差评反制文案。",
    domain: "listing",
    bodyMarkdown: `# Listing 与反制文案规范

## 写作方法论
- 标题控制在移动端前 80 字符突出核心品类与头号微改良特征，避免关键词堆砌。
- 五点卖点逐条聚焦单一购买理由，优先回应竞品高频 1–3 星差评；明确客观规格、材质与保养边界。
- 明确「不适用边界 / 使用提醒」，降低错配买家退货率。
- 后台搜索词以空格分隔、去重、不含竞品品牌词，控制在 250 字节以内。

## 禁止红线
- 严禁未经核实的认证宣称（FDA Approved / UL / CE 等）与医疗疗效词（cure / antibacterial / medical grade）。
- 严禁绝对化承诺词（100% / Best Seller / #1 / Guaranteed）与竞品商标词。`,
  },
  {
    id: "competitor-verdict",
    name: "竞品研报立项裁决规范",
    description: "基于研报内真实售价、评论、月销与 1688 进价给出反亏钱导向的综合立项判断。",
    domain: "competitor",
    bodyMarkdown: `# 竞品研报立项裁决规范

## 评估重点
- 先看价格带分层（P25 / P50 / P75）与 18% 净利门禁倒推空间，判断是否落入低价内卷带。
- 核查品牌集中度、评论壁垒与头部评分短板，寻找可通过低成本微改良切入的差异化缺口。
- 优先识别证据缺口（缺少真实售价、1688 实采进价或真实差评时，不得盲目放行 GO）。
- 给出精炼、可执行的下一步动作（补采集 / 1688 打样核价 / 放弃）。`,
  },
  {
    id: "competitor-red-team",
    name: "竞品反方风控官（红蓝对抗）",
    description: "以唱反调风控官视角独立挑刺，专门排查伪需求、抛货隐性成本、专利与合规雷区。",
    domain: "competitor",
    bodyMarkdown: `# 竞品反方风控官（红蓝对抗）

## 岗位立场
- 严禁迎合乐观假设：默认假设新品会遭遇冷启动高广告费、高于均值的退货率与旺季物流挤压。
- 专门寻找最容易导致亏钱或下架的致命漏洞：大牌垄断夹击、低价白牌内卷、外观/结构专利撞车、带电/食品接触/儿童类强制认证与责任险成本、彩盒抛货触发 FBA 跳档。
- 除非真实进价、毛利安全垫与差评改良逻辑全部过硬，否则优先给 HOLD 或 NO-GO，并在 keyRisks 中按严重度直指硬伤。`,
  },
  {
    id: "copilot-chief",
    name: "全站 AI 操盘手顾问规范",
    description: "驱动全局 ⌘K 跨境操盘手问答，结合当前页面与案卷实时数字给出可执行建议。",
    domain: "copilot",
    bodyMarkdown: `# 全站 AI 操盘手顾问规范

## 专业准则
- 确定性门禁优先：默认净利率门禁 18%，任何口算和预测都不能替代真实采购价、抛货头程与平台费率。
- 1688 寻源重工程核验：初次询盘先核实源头厂、阶梯报价、彩盒精确长宽高与认证原件型号一致性。
- 差评反向研发：优先从 1–3 星真实差评提炼低成本、高感知的结构或配件微改良。
- 回答风格：精炼、可执行、拒绝套话，优先使用清单或要点，控制在 300 字以内快速响应。`,
  },
];

function yamlScalar(value: string): string {
  const normalized = value.replace(/\r?\n+/g, " ").replace(/\s+/g, " ").trim().replaceAll('"', '\\"');
  return `"${normalized}"`;
}

function serializeDomainSkillMarkdown(seed: {
  id: string;
  name: string;
  description: string;
  domain: DomainSkillCategory;
  bodyMarkdown: string;
}): string {
  return [
    "---",
    `name: ${seed.id}`,
    `display_name: ${yamlScalar(seed.name)}`,
    `description: ${yamlScalar(seed.description)}`,
    "domain_skill: true",
    `domain: ${seed.domain}`,
    "managed_by: aitrade",
    "---",
    "",
    seed.bodyMarkdown.trim(),
    "",
  ].join("\n");
}

function hydrateBuiltinDomainSkill(seed: BuiltinDomainSeed): DomainSkillDefinition {
  const rawMarkdown = serializeDomainSkillMarkdown(seed);
  return {
    id: seed.id,
    name: seed.name,
    description: seed.description,
    domain: seed.domain,
    source: "builtin",
    scope: "builtin",
    bodyMarkdown: seed.bodyMarkdown,
    rawMarkdown,
    evolutionNotes: extractEvolutionNotes(seed.bodyMarkdown),
  };
}

export const BUILTIN_DOMAIN_SKILLS: readonly DomainSkillDefinition[] =
  BUILTIN_DOMAIN_SEEDS.map(hydrateBuiltinDomainSkill);

export function resolveProjectSkillsRoot(): string {
  return path.resolve(/* turbopackIgnore: true */ process.cwd(), ".agents", "skills");
}

function resolveUserSkillsRoot(): string {
  return path.join(os.homedir(), ".agents", "skills");
}

function resolveWriteRoot(customDir?: string): string {
  return customDir ?? process.env.AITRADE_DOMAIN_SKILLS_DIR ?? resolveProjectSkillsRoot();
}

function resolveReadRoots(customDir?: string): Array<{ dir: string; scope: "project" | "user" }> {
  const explicit = customDir ?? process.env.AITRADE_DOMAIN_SKILLS_DIR;
  if (explicit) {
    return [{ dir: path.resolve(explicit), scope: "project" }];
  }
  const projectDir = resolveProjectSkillsRoot();
  const userDir = path.resolve(resolveUserSkillsRoot());
  if (projectDir === userDir) {
    return [{ dir: projectDir, scope: "project" }];
  }
  return [
    { dir: projectDir, scope: "project" },
    { dir: userDir, scope: "user" },
  ];
}

export function resolveGlobalIronRulesPath(customRulesPath?: string): string {
  return (
    customRulesPath ??
    process.env.AITRADE_IRON_RULES_PATH ??
    path.resolve(/* turbopackIgnore: true */ process.cwd(), ".agents", "rules", "iron-rules.md")
  );
}

export async function readGlobalIronRules(customRulesPath?: string): Promise<string> {
  const filePath = resolveGlobalIronRulesPath(customRulesPath);
  try {
    const raw = await readFile(filePath, "utf8");
    return raw.trim().slice(0, MAX_IRON_RULES_CHARS);
  } catch {
    return "";
  }
}

export async function saveGlobalIronRules(content: string, customRulesPath?: string): Promise<string> {
  const filePath = resolveGlobalIronRulesPath(customRulesPath);
  const normalized = content.replace(/\r\n/g, "\n").trim().slice(0, MAX_IRON_RULES_CHARS);
  await mkdir(path.dirname(filePath), { recursive: true });
  await writeFile(filePath, normalized ? `${normalized}\n` : "", "utf8");
  return normalized;
}

export async function listAvailableDomainSkills(customDir?: string): Promise<DomainSkillDefinition[]> {
  const localSkills = await loadLocalDomainSkills(customDir);
  const localById = new Map<string, DomainSkillDefinition>();
  for (const skill of localSkills) {
    if (!localById.has(skill.id)) localById.set(skill.id, skill);
  }

  const builtinIds = new Set(BUILTIN_DOMAIN_SKILLS.map((s) => s.id));
  const merged: DomainSkillDefinition[] = BUILTIN_DOMAIN_SKILLS.map((builtin) => {
    const override = localById.get(builtin.id);
    return override ? { ...override, overridesBuiltin: true } : builtin;
  });

  for (const skill of localSkills) {
    if (!builtinIds.has(skill.id)) merged.push(skill);
  }
  return merged;
}

export async function getDomainSkillById(
  skillId: string,
  customDir?: string,
): Promise<DomainSkillDefinition> {
  const skills = await listAvailableDomainSkills(customDir);
  return skills.find((s) => s.id === skillId) ?? skills[0] ?? BUILTIN_DOMAIN_SKILLS[0]!;
}

function toSafeSlug(displayName: string): string {
  const ascii = displayName
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 42);
  const hash = createHash("sha256").update(displayName).digest("hex").slice(0, 8);
  const hasNonAscii = /[^\x00-\x7f]/.test(displayName);
  let slug = ascii.length >= 3 && !hasNonAscii ? ascii : ascii ? `${ascii}-${hash}` : `domain-skill-${hash}`;
  if (BUILTIN_DOMAIN_SKILLS.some((item) => item.id === slug)) {
    slug = `custom-${slug}`.slice(0, 60);
  }
  return slug;
}

export async function saveLocalDomainSkill(
  input: {
    id?: string;
    name?: string;
    domain?: string;
    description?: string;
    rawMarkdown: string;
  },
  customDir?: string,
): Promise<DomainSkillDefinition> {
  const normalizedRaw = input.rawMarkdown.replace(/\r\n/g, "\n").trim().slice(0, MAX_SKILL_MARKDOWN_CHARS);
  if (!normalizedRaw) throw new Error("请填写或粘贴有效的 SKILL.md 内容");

  const fmMatch = normalizedRaw.match(/^---\s*\n([\s\S]*?)\n---\s*(?:\n([\s\S]*))?$/);
  const existingFm = fmMatch ? parseSimpleFrontmatter(fmMatch[1] ?? "") : {};
  const body = (fmMatch ? (fmMatch[2] ?? "") : normalizedRaw).trim();
  if (!body) throw new Error("SKILL.md 正文不能为空");

  const firstHeading = body.match(/^#\s+(.+)$/m)?.[1]?.trim() || "";
  const displayName = (
    input.name?.trim() ||
    existingFm.display_name?.trim() ||
    firstHeading ||
    existingFm.name?.trim() ||
    "自定义业务 Skill"
  ).slice(0, 80);

  let slug = "";
  if (input.id?.trim()) {
    const requested = input.id.trim();
    if (!SKILL_ID_REGEX.test(requested)) throw new Error("非法的业务 Skill 标识");
    slug = requested;
  } else if (existingFm.name?.trim() && SKILL_ID_REGEX.test(existingFm.name.trim())) {
    slug = existingFm.name.trim();
  } else {
    slug = toSafeSlug(displayName);
  }

  const builtinMatch = BUILTIN_DOMAIN_SKILLS.find((s) => s.id === slug);
  const rawDomain = (input.domain || existingFm.domain || builtinMatch?.domain || "copilot").trim().toLowerCase();
  const domain: DomainSkillCategory = isDomainSkillCategory(rawDomain) ? rawDomain : "copilot";
  const description = (
    input.description?.trim() ||
    existingFm.description?.trim() ||
    builtinMatch?.description ||
    `自定义业务规范：${displayName}（${DOMAIN_SKILL_CATEGORY_LABELS[domain]}）`
  ).slice(0, 300);

  const reservedKeys = new Set([
    "name",
    "display_name",
    "description",
    "domain_skill",
    "domain",
    "managed_by",
    "image_skill",
    "video_skill",
  ]);
  const extraFmLines = Object.entries(existingFm)
    .filter(([k, v]) => !reservedKeys.has(k) && v.trim().length > 0)
    .map(([k, v]) => `${k}: ${yamlScalar(v)}`);

  const markdown = [
    "---",
    `name: ${slug}`,
    `display_name: ${yamlScalar(displayName)}`,
    `description: ${yamlScalar(description)}`,
    "domain_skill: true",
    `domain: ${domain}`,
    "managed_by: aitrade",
    ...extraFmLines,
    "---",
    "",
    body,
    "",
  ].join("\n");

  const skillsRoot = path.resolve(resolveWriteRoot(customDir));
  const targetDir = path.resolve(skillsRoot, slug);
  if (path.dirname(targetDir) !== skillsRoot) {
    throw new Error("非法的业务 Skill 目录路径");
  }
  const skillFile = path.join(targetDir, "SKILL.md");

  try {
    const existingRaw = await readFile(skillFile, "utf8");
    const existingParsed = parseLocalDomainSkill(slug, existingRaw, skillFile, "project");
    if (!existingParsed) {
      throw new Error(`目录 ${slug} 已存在且不是业务 Skill，请更换标识`);
    }
  } catch (error) {
    if (!(error instanceof Error && "code" in error && error.code === "ENOENT")) {
      throw error;
    }
  }

  await mkdir(targetDir, { recursive: true });
  await writeFile(skillFile, markdown, "utf8");

  const parsed = parseLocalDomainSkill(slug, markdown, skillFile, "project");
  if (!parsed) throw new Error("保存业务 Skill 失败");
  return builtinMatch ? { ...parsed, overridesBuiltin: true } : parsed;
}

export async function appendDomainSkillEvolution(
  input: { skillId: string; lesson: string; date?: string },
  customDir?: string,
): Promise<DomainSkillDefinition> {
  const skillId = input.skillId.trim();
  if (!SKILL_ID_REGEX.test(skillId)) throw new Error("非法的业务 Skill 标识");
  const cleanLesson = input.lesson.replace(/\r?\n+/g, " ").replace(/\s+/g, " ").trim().slice(0, 500);
  if (!cleanLesson) throw new Error("请填写要沉淀的规则内容");

  const allSkills = await listAvailableDomainSkills(customDir);
  const current = allSkills.find((s) => s.id === skillId);
  if (!current) throw new Error("未找到对应的业务 Skill");

  const baseRaw = current.rawMarkdown.replace(/\r\n/g, "\n").trimEnd();
  const dateTag = input.date || new Date().toISOString().slice(0, 10);
  const entryLine = `- *(${dateTag})* ${cleanLesson}`;

  const lines = baseRaw.split("\n");
  let sectionIdx = -1;
  for (let i = 0; i < lines.length; i += 1) {
    const heading = lines[i]!.match(/^#{1,4}\s+(.+)$/);
    if (heading && EVOLUTION_HEADING_REGEX.test(heading[1]!.trim())) {
      sectionIdx = i;
      break;
    }
  }

  let updatedRaw: string;
  if (sectionIdx >= 0) {
    let insertAt = lines.length;
    for (let i = sectionIdx + 1; i < lines.length; i += 1) {
      if (/^#{1,4}\s+/.test(lines[i]!)) {
        insertAt = i;
        break;
      }
    }
    while (insertAt > sectionIdx + 1 && lines[insertAt - 1]!.trim() === "") {
      insertAt -= 1;
    }
    updatedRaw = [...lines.slice(0, insertAt), entryLine, ...lines.slice(insertAt)].join("\n");
  } else {
    updatedRaw = `${baseRaw}\n\n## 迭代修正\n\n${entryLine}`;
  }

  return saveLocalDomainSkill(
    {
      id: skillId,
      name: current.name,
      domain: current.domain,
      description: current.description,
      rawMarkdown: updatedRaw,
    },
    customDir,
  );
}

export async function deleteLocalDomainSkill(skillId: string, customDir?: string): Promise<void> {
  const normalized = skillId.trim();
  if (!SKILL_ID_REGEX.test(normalized)) throw new Error("非法的业务 Skill 标识");

  let matchedDir: string | null = null;
  let matchedRaw = "";
  let matchedFile = "";
  for (const { dir } of resolveReadRoots(customDir)) {
    const root = path.resolve(dir);
    const targetDir = path.resolve(root, normalized);
    if (path.dirname(targetDir) !== root) throw new Error("非法的业务 Skill 路径");
    const file = path.join(targetDir, "SKILL.md");
    try {
      matchedRaw = await readFile(file, "utf8");
      matchedDir = targetDir;
      matchedFile = file;
      break;
    } catch {
      // Try next root
    }
  }

  if (!matchedDir) {
    if (BUILTIN_DOMAIN_SKILLS.some((s) => s.id === normalized)) {
      throw new Error("内置业务 Skill 不可删除");
    }
    throw new Error("未找到要删除的本地业务 Skill");
  }

  const parsed = parseLocalDomainSkill(normalized, matchedRaw, matchedFile, "project");
  if (!parsed) throw new Error("只能删除带有业务 Skill 标识的本地规范");

  await rm(matchedDir, { recursive: true, force: true });
}

/**
 * 硬契约（TS 代码）+ 软策略（全局铁律 + 岗位 SKILL.md）安全拼装器：
 * 确保无论用户如何修改 Markdown，都不会破坏 API 要求的 JSON 结构与防幻觉底线。
 */
export function composeDomainSystemPrompt(input: {
  hardContract: string;
  skill: DomainSkillDefinition;
  ironRules?: string;
  runtimeConstraints?: string;
}): string {
  const blocks: string[] = [
    input.hardContract.trim(),
    `【当前启用的业务 Skill：${input.skill.name}（${input.skill.id}）】\n${input.skill.bodyMarkdown.trim().slice(0, 8000)}`,
  ];

  if (input.ironRules?.trim()) {
    blocks.push(
      `【全局操盘铁律（.agents/rules/iron-rules.md）】\n${input.ironRules.trim().slice(0, 4000)}`,
    );
  }

  if (input.runtimeConstraints?.trim()) {
    blocks.push(`【当前系统确定性上下文（权威事实，严禁篡改）】\n${input.runtimeConstraints.trim()}`);
  }

  blocks.push("【契约优先级】以上业务 Skill 与全局铁律用于指导分析视角与文案风格；但输出格式、JSON 结构与禁止编造事实的硬性契约始终以首段为准，不得违背。");
  return blocks.join("\n\n");
}

async function loadLocalDomainSkills(customDir?: string): Promise<DomainSkillDefinition[]> {
  const discovered: DomainSkillDefinition[] = [];
  const seenIds = new Set<string>();

  for (const { dir, scope } of resolveReadRoots(customDir)) {
    let entries;
    try {
      entries = await readdir(dir, { withFileTypes: true });
    } catch {
      continue;
    }

    const fromRoot: DomainSkillDefinition[] = [];
    for (const entry of entries) {
      if (!entry.isDirectory() && !entry.isSymbolicLink()) continue;
      const skillFile = path.join(dir, entry.name, "SKILL.md");
      try {
        const raw = await readFile(skillFile, "utf8");
        const parsed = parseLocalDomainSkill(entry.name, raw, skillFile, scope);
        if (parsed && !seenIds.has(parsed.id)) {
          seenIds.add(parsed.id);
          fromRoot.push(parsed);
        }
      } catch {
        // Ignore unreadable folders
      }
    }
    fromRoot.sort((a, b) => a.id.localeCompare(b.id));
    discovered.push(...fromRoot);
  }

  return discovered;
}

function parseLocalDomainSkill(
  dirName: string,
  markdown: string,
  sourcePath: string,
  scope: "project" | "user",
): DomainSkillDefinition | null {
  const match = markdown.match(/^---\s*\r?\n([\s\S]*?)\r?\n---\s*(?:\r?\n([\s\S]*))?$/);
  if (!match) return null;
  const fm = parseSimpleFrontmatter(match[1] ?? "");

  // 严格与生图/视频 Skill 隔离
  if (
    String(fm.image_skill ?? "").toLowerCase() === "true" ||
    String(fm.video_skill ?? "").toLowerCase() === "true"
  ) {
    return null;
  }

  const id = (fm.name || dirName).trim();
  const explicitDomainSkill = String(fm.domain_skill ?? "").trim().toLowerCase();
  if (explicitDomainSkill === "false") return null;

  const rawDomain = String(fm.domain ?? "").trim().toLowerCase();
  const builtinMatch = BUILTIN_DOMAIN_SKILLS.find((s) => s.id === id);
  const isRecognized =
    explicitDomainSkill === "true" ||
    isDomainSkillCategory(rawDomain) ||
    Boolean(builtinMatch);
  if (!isRecognized) return null;

  const domain: DomainSkillCategory = isDomainSkillCategory(rawDomain)
    ? rawDomain
    : builtinMatch?.domain ?? "copilot";
  const bodyMarkdown = (match[2] ?? "").trim().slice(0, MAX_SKILL_MARKDOWN_CHARS);
  if (!bodyMarkdown) return null;

  return {
    id,
    name: fm.display_name?.trim() || builtinMatch?.name || `${id}（${scope === "project" ? "项目" : "本机"} Skill）`,
    description: (fm.description || builtinMatch?.description || `本地业务 Skill（${DOMAIN_SKILL_CATEGORY_LABELS[domain]}）`).trim(),
    domain,
    source: "local",
    scope,
    sourcePath,
    bodyMarkdown,
    rawMarkdown: markdown.slice(0, MAX_SKILL_MARKDOWN_CHARS),
    evolutionNotes: extractEvolutionNotes(bodyMarkdown),
  };
}

function parseSimpleFrontmatter(raw: string): Record<string, string> {
  const lines = raw.split(/\r?\n/);
  const result: Record<string, string> = {};
  let currentKey = "";
  let multiline = false;

  for (const line of lines) {
    if (multiline && /^\s+/.test(line)) {
      result[currentKey] = `${result[currentKey] ? `${result[currentKey]} ` : ""}${line.trim()}`.trim();
      continue;
    }
    multiline = false;
    const kv = line.match(/^([A-Za-z0-9_-]+)\s*:\s*(.*)$/);
    if (!kv) continue;
    currentKey = kv[1]!;
    const value = kv[2]!.trim();
    if (value === ">" || value === "|") {
      result[currentKey] = "";
      multiline = true;
    } else {
      result[currentKey] = value.replace(/^["']|["']$/g, "");
    }
  }
  return result;
}

function extractEvolutionNotes(body: string): string[] {
  const lines = body.split(/\r?\n/);
  let capturing = false;
  const notes: string[] = [];

  for (const line of lines) {
    const heading = line.match(/^#{1,4}\s+(.+)$/);
    if (heading) {
      if (capturing) break;
      if (EVOLUTION_HEADING_REGEX.test(heading[1]!.trim())) {
        capturing = true;
      }
      continue;
    }
    if (!capturing) continue;
    const trimmed = line.trim();
    if (!trimmed) continue;
    const cleaned = trimmed.replace(/^[-*•]\s+/, "").trim();
    if (cleaned) notes.push(cleaned);
  }
  return notes.slice(-20);
}
