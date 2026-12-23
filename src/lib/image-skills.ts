import { createHash } from "node:crypto";
import { mkdir, readdir, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import {
  IMAGE_SLOT_LABELS,
  SUPPORTED_IMAGE_ASSET_TYPES,
  isSupportedImageSlot,
  normalizeAspectRatio,
  type ComposedImagePackItem,
  type ComposedImagePrompt,
  type ImageAspectRatio,
  type ImageAssetSlot,
  type ImagePackSlotSpec,
  type ImagePromptContext,
  type ImageSkillDefinition,
  type ImageSkillScope,
} from "./image-skills-types.ts";

export {
  IMAGE_SLOT_LABELS,
  SUPPORTED_IMAGE_ASSET_TYPES,
  isSupportedImageSlot,
  normalizeAspectRatio,
  type ComposedImagePackItem,
  type ComposedImagePrompt,
  type ImageAspectRatio,
  type ImageAssetSlot,
  type ImagePackSlotSpec,
  type ImagePromptContext,
  type ImageSkillDefinition,
  type ImageSkillScope,
};

const MAX_SKILL_MARKDOWN_CHARS = 16_000;
const MAX_VISUAL_RULES_CHARS = 12_000;
const MAX_STYLE_REF_FILES = 3;
const MAX_STYLE_REF_BYTES = 8 * 1024 * 1024;
const SKILL_ID_REGEX = /^[a-z0-9][a-z0-9-]{0,63}$/;
const STYLE_REF_FILE_REGEX = /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,95}\.(?:png|jpe?g|webp)$/i;
const EVOLUTION_HEADING_REGEX = /^(?:迭代修正|进化沉淀规则|evolution(?:\s+log|\s+rules)?|visual\s+corrections?)$/i;
const PACK_SLOTS_HEADING_REGEX = /^(?:套图槽位|套图编排|pack\s*slots?|shot\s*list)$/i;

export const DEFAULT_PACK_SLOTS: readonly ImagePackSlotSpec[] = [
  {
    slot: "main_image",
    aspectRatio: "1:1",
    label: "主图 · 纯白底英雄视角",
    brief: "Pure white background #FFFFFF, 45-degree hero angle, product occupies 85% of frame, zero text or props.",
  },
  {
    slot: "feature_image",
    aspectRatio: "4:5",
    label: "副图 · 卖点与痛点反制留白",
    brief: "Highlight core structural differentiator cleanly with 35% smooth negative space reserved for typography; zero rendered text.",
  },
  {
    slot: "lifestyle_image",
    aspectRatio: "4:5",
    label: "副图 · 本土生活场景代入",
    brief: "Authentic target-market home interior with natural daylight showing true-to-life scale and effortless usage.",
  },
  {
    slot: "packaging_image",
    aspectRatio: "1:1",
    label: "副图 · 开箱配件全家福",
    brief: "Clean top-down flat-lay displaying main unit and every included accessory neatly aligned with zero unverified props.",
  },
];

export const BUILTIN_IMAGE_SKILLS: readonly ImageSkillDefinition[] = [
  {
    id: "amazon-main-white",
    name: "亚马逊纯白底主图",
    description: "纯白背景 RGB(255,255,255)、商品主体占比 ≥85%、棚拍柔光质感，严格去除一切文字与促销角标。",
    slot: "main_image",
    aspectRatio: "1:1",
    source: "builtin",
    scope: "builtin",
    bestFor: "Amazon / 平台首图合规上架",
    styleDirectives:
      "Commercial studio product photography on a seamless pure white background (#FFFFFF). Center the complete product cleanly occupying 85% of the frame, crisp natural contact shadow, softbox diffused studio lighting, sharp focus across materials and edges, true-to-life color accuracy.",
    negativeDirectives:
      "text, typography, badges, stickers, watermarks, promotional banners, price tags, brand logos not on the product, cluttered props, cropped product edges, dark or tinted background",
  },
  {
    id: "us-lifestyle-scene",
    name: "欧美生活场景图",
    description: "结合目标客群与北美/欧洲现代家居或户外实景，展示真实比例、使用状态与自然光氛围。",
    slot: "lifestyle_image",
    aspectRatio: "4:5",
    source: "builtin",
    scope: "builtin",
    bestFor: "副图生活代入 / 独立站主图",
    styleDirectives:
      "Authentic editorial lifestyle product photography in a warm, sunlit modern North American or European living environment matched to the target user. Show natural scale in context, shallow depth of field keeping the product crisp in foreground, clean lived-in textures without visual clutter.",
    negativeDirectives:
      "overly glossy CGI look, distorted hands or anatomy, floating objects, unreadable fake labels, promotional overlays, watermarks, exaggerated scale",
  },
  {
    id: "jp-minimal-detail",
    name: "日站极简细节图",
    description: "针对日本站点的柔和自然光与紧凑居家空间感，突出工艺材质、接口细节与精巧收纳。",
    slot: "feature_image",
    aspectRatio: "1:1",
    source: "builtin",
    scope: "builtin",
    bestFor: "JP 站主图/副图 · 工艺与材质特写",
    styleDirectives:
      "Japanese minimalist editorial product photography, soft morning window light, calm neutral wood and linen tones, compact tidy interior setting. Highlight fine surface texture, joints, tactile finishes, and precision engineering with restrained framing.",
    negativeDirectives:
      "neon colors, harsh flash shadows, crowded props, oversized English banners, fake certifications, low-res plastic glare",
  },
  {
    id: "painpoint-callout-base",
    name: "差评痛点反制留白底图",
    description: "针对竞品 TOP 差评痛点构图，在画幅一侧预留干净负空间，供后期人工叠加精准卖点文字，避免 AI 写错字。",
    slot: "feature_image",
    aspectRatio: "4:5",
    source: "builtin",
    scope: "builtin",
    bestFor: "A+ / 五点反制卖点底图（预留文字区）",
    styleDirectives:
      "Clean e-commerce infographic base photography with asymmetric composition: position the product sharply on the left or lower two-thirds while keeping at least 35% clean, smooth, uncluttered negative space on the opposite side for later typography placement. Emphasize the upgraded structural or functional feature visually.",
    negativeDirectives:
      "any rendered text, garbled letters, fake callout arrows, fake charts, percentage badges, certification seals, watermarks",
  },
  {
    id: "packaging-flatlay",
    name: "包装清单全家福",
    description: "按商品定义中的包装清单生成俯拍或 45° 规整陈列图，确保主机与配件数量清晰可核对。",
    slot: "packaging_image",
    aspectRatio: "1:1",
    source: "builtin",
    scope: "builtin",
    bestFor: "包装清单副图 · 减少配件误解退货",
    styleDirectives:
      "Organized 45-degree or top-down flatlay studio photography on a clean light neutral surface. Arrange the main unit alongside every included accessory neatly spaced and parallel so buyers can clearly count every item in the box.",
    negativeDirectives:
      "extra unmentioned accessories, tangled cables, text overlays, fake manual copy, overlapping hidden parts, dark muddy shadows",
  },
];

function serializeBuiltinSkillMarkdown(skill: ImageSkillDefinition): string {
  return [
    "---",
    `name: ${skill.id}`,
    `display_name: ${yamlScalar(skill.name)}`,
    `description: ${yamlScalar(skill.description)}`,
    "image_skill: true",
    `slot: ${skill.slot}`,
    `aspect_ratio: ${skill.aspectRatio}`,
    `best_for: ${yamlScalar(skill.bestFor)}`,
    "managed_by: aitrade",
    "---",
    "",
    `# ${skill.name}`,
    "",
    "## Style Directives",
    "",
    skill.styleDirectives,
    "",
    "## Negative Directives",
    "",
    skill.negativeDirectives,
    "",
  ].join("\n");
}

function hydrateBuiltinSkill(skill: ImageSkillDefinition): ImageSkillDefinition {
  const rawMarkdown = serializeBuiltinSkillMarkdown(skill);
  const bodyMarkdown = [
    `# ${skill.name}`,
    "",
    "## Style Directives",
    "",
    skill.styleDirectives,
    "",
    "## Negative Directives",
    "",
    skill.negativeDirectives,
  ].join("\n");
  return {
    ...skill,
    scope: "builtin",
    bodyMarkdown,
    rawMarkdown,
    evolutionNotes: [],
  };
}

export async function listAvailableImageSkills(customDir?: string): Promise<ImageSkillDefinition[]> {
  const localSkills = await loadLocalImageSkills(customDir);
  const localById = new Map<string, ImageSkillDefinition>();
  for (const skill of localSkills) {
    if (!localById.has(skill.id)) {
      localById.set(skill.id, skill);
    }
  }

  const builtinIds = new Set(BUILTIN_IMAGE_SKILLS.map((skill) => skill.id));
  const merged: ImageSkillDefinition[] = BUILTIN_IMAGE_SKILLS.map((builtin) => {
    const override = localById.get(builtin.id);
    if (override) {
      return { ...override, overridesBuiltin: true };
    }
    return hydrateBuiltinSkill(builtin);
  });

  for (const skill of localSkills) {
    if (!builtinIds.has(skill.id)) {
      merged.push(skill);
    }
  }
  return merged;
}

export async function getImageSkillById(skillId: string, customDir?: string): Promise<ImageSkillDefinition> {
  const skills = await listAvailableImageSkills(customDir);
  return skills.find((skill) => skill.id === skillId) ?? skills[0] ?? hydrateBuiltinSkill(BUILTIN_IMAGE_SKILLS[0]!);
}

export function buildCustomImageSkill(input: {
  name?: string;
  slot?: string;
  aspectRatio?: string;
  styleDirectives: string;
  negativeDirectives?: string;
}): ImageSkillDefinition {
  const slot: ImageAssetSlot = input.slot && isSupportedImageSlot(input.slot) ? input.slot : "lifestyle_image";
  const aspectRatio = normalizeAspectRatio(input.aspectRatio, "1:1");
  const name = input.name?.trim() || "自定义视觉规范";
  const styleDirectives = input.styleDirectives.trim();
  if (!styleDirectives) {
    throw new Error("选择「自定义规范」时，请填写自定义风格与构图规范");
  }
  const negativeDirectives =
    input.negativeDirectives?.trim() ||
    "watermarks, garbled text, unverified certification badges, distorted product parts";

  return {
    id: "custom",
    name,
    description: "用户按本次商品拍摄与视觉需求定制的生图规范。",
    slot,
    aspectRatio,
    source: "custom",
    scope: "custom",
    bestFor: "自定义风格与构图",
    styleDirectives,
    negativeDirectives,
    bodyMarkdown: `## Style Directives\n\n${styleDirectives}\n\n## Negative Directives\n\n${negativeDirectives}`,
    evolutionNotes: [],
  };
}

export function resolveProjectImageSkillsRoot(): string {
  return path.resolve(/* turbopackIgnore: true */ process.cwd(), ".agents", "skills");
}

function resolveUserImageSkillsRoot(): string {
  return path.join(os.homedir(), ".agents", "skills");
}

function resolveWriteSkillsRoot(customDir?: string): string {
  return customDir ?? process.env.AITRADE_IMAGE_SKILLS_DIR ?? resolveProjectImageSkillsRoot();
}

function resolveReadSkillsRoots(customDir?: string): Array<{ dir: string; scope: "project" | "user" }> {
  const explicit = customDir ?? process.env.AITRADE_IMAGE_SKILLS_DIR;
  if (explicit) {
    return [{ dir: path.resolve(explicit), scope: "project" }];
  }
  const projectDir = resolveProjectImageSkillsRoot();
  const userDir = path.resolve(resolveUserImageSkillsRoot());
  if (projectDir === userDir) {
    return [{ dir: projectDir, scope: "project" }];
  }
  return [
    { dir: projectDir, scope: "project" },
    { dir: userDir, scope: "user" },
  ];
}

export function resolveGlobalVisualRulesPath(customRulesPath?: string): string {
  return (
    customRulesPath ??
    process.env.AITRADE_VISUAL_RULES_PATH ??
    path.resolve(/* turbopackIgnore: true */ process.cwd(), ".agents", "rules", "visual-rules.md")
  );
}

export async function readGlobalVisualRules(customRulesPath?: string): Promise<string> {
  const filePath = resolveGlobalVisualRulesPath(customRulesPath);
  try {
    const raw = await readFile(filePath, "utf8");
    return raw.trim().slice(0, MAX_VISUAL_RULES_CHARS);
  } catch {
    return "";
  }
}

export async function saveGlobalVisualRules(content: string, customRulesPath?: string): Promise<string> {
  const filePath = resolveGlobalVisualRulesPath(customRulesPath);
  const normalized = content.replace(/\r\n/g, "\n").trim().slice(0, MAX_VISUAL_RULES_CHARS);
  await mkdir(path.dirname(filePath), { recursive: true });
  await writeFile(filePath, normalized ? `${normalized}\n` : "", "utf8");
  return normalized;
}

function toSafeSkillSlug(displayName: string): string {
  const ascii = displayName
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 42);
  const hash = createHash("sha256").update(displayName).digest("hex").slice(0, 8);
  const hasNonAscii = /[^\x00-\x7f]/.test(displayName);
  let slug = ascii.length >= 3 && !hasNonAscii ? ascii : ascii ? `${ascii}-${hash}` : `custom-image-${hash}`;
  if (slug === "custom" || BUILTIN_IMAGE_SKILLS.some((item) => item.id === slug)) {
    slug = `custom-${slug}`.slice(0, 60);
  }
  return slug;
}

function yamlScalar(value: string): string {
  const normalized = value.replace(/\r?\n+/g, " ").replace(/\s+/g, " ").trim().replaceAll('"', '\\"');
  return `"${normalized}"`;
}

function normalizeImportedSkillMarkdown(input: {
  rawMarkdown: string;
  id?: string;
  name?: string;
  description?: string;
  slot?: string;
  aspectRatio?: string;
}): { slug: string; markdown: string } {
  const normalizedRaw = input.rawMarkdown.replace(/\r\n/g, "\n").trim().slice(0, MAX_SKILL_MARKDOWN_CHARS);
  if (!normalizedRaw) {
    throw new Error("请粘贴或上传有效的 SKILL.md 内容");
  }

  const fmMatch = normalizedRaw.match(/^---\s*\n([\s\S]*?)\n---\s*(?:\n([\s\S]*))?$/);
  const existingFm = fmMatch ? parseSimpleFrontmatter(fmMatch[1] ?? "") : {};
  const body = (fmMatch ? (fmMatch[2] ?? "") : normalizedRaw).trim();
  if (!body) {
    throw new Error("SKILL.md 正文不能为空");
  }

  const firstHeading = body.match(/^#\s+(.+)$/m)?.[1]?.trim() || "";
  const displayName = (
    input.name?.trim() ||
    existingFm.display_name?.trim() ||
    firstHeading ||
    existingFm.name?.trim() ||
    "导入生图规范"
  ).slice(0, 80);

  let slug = "";
  if (input.id?.trim()) {
    const requested = input.id.trim();
    if (!SKILL_ID_REGEX.test(requested) || requested === "custom") {
      throw new Error("非法的视觉规范标识");
    }
    slug = requested;
  } else if (existingFm.name?.trim() && SKILL_ID_REGEX.test(existingFm.name.trim()) && existingFm.name.trim() !== "custom") {
    slug = existingFm.name.trim();
  } else {
    slug = toSafeSkillSlug(displayName);
  }

  const slot: ImageAssetSlot =
    input.slot && isSupportedImageSlot(input.slot)
      ? input.slot
      : existingFm.slot && isSupportedImageSlot(existingFm.slot)
        ? existingFm.slot
        : "lifestyle_image";
  const aspectRatio = normalizeAspectRatio(input.aspectRatio || existingFm.aspect_ratio, "1:1");
  const description = (
    input.description?.trim() ||
    existingFm.description?.trim() ||
    `导入生图 Skill：${displayName}（${IMAGE_SLOT_LABELS[slot]} · ${aspectRatio}）`
  ).slice(0, 300);
  const bestFor = (existingFm.best_for?.trim() || `项目 Skill · ${IMAGE_SLOT_LABELS[slot]}`).slice(0, 120);

  // 保留外部 SKILL.md 中其它自定义 frontmatter 字段，确保兼容第三方生态
  const reservedKeys = new Set([
    "name",
    "display_name",
    "description",
    "image_skill",
    "slot",
    "aspect_ratio",
    "best_for",
    "managed_by",
  ]);
  const extraFmLines = Object.entries(existingFm)
    .filter(([k, v]) => !reservedKeys.has(k) && v.trim().length > 0)
    .map(([k, v]) => `${k}: ${yamlScalar(v)}`);

  const markdown = [
    "---",
    `name: ${slug}`,
    `display_name: ${yamlScalar(displayName)}`,
    `description: ${yamlScalar(description)}`,
    "image_skill: true",
    `slot: ${slot}`,
    `aspect_ratio: ${aspectRatio}`,
    `best_for: ${yamlScalar(bestFor)}`,
    "managed_by: aitrade",
    ...extraFmLines,
    "---",
    "",
    body,
    "",
  ].join("\n");

  return { slug, markdown };
}

export async function saveLocalImageSkill(
  input: {
    id?: string;
    name?: string;
    description?: string;
    slot?: string;
    aspectRatio?: string;
    styleDirectives?: string;
    negativeDirectives?: string;
    rawMarkdown?: string;
  },
  customDir?: string,
): Promise<ImageSkillDefinition> {
  const skillsRoot = path.resolve(resolveWriteSkillsRoot(customDir));
  let slug: string;
  let markdown: string;

  if (typeof input.rawMarkdown === "string" && input.rawMarkdown.trim().length > 0) {
    const normalized = normalizeImportedSkillMarkdown({
      rawMarkdown: input.rawMarkdown,
      id: input.id,
      name: input.name,
      description: input.description,
      slot: input.slot,
      aspectRatio: input.aspectRatio,
    });
    slug = normalized.slug;
    markdown = normalized.markdown;
  } else {
    const displayName = (input.name ?? "").trim().slice(0, 80);
    if (!displayName) throw new Error("请填写自定义规范名称后再保存");

    const built = buildCustomImageSkill({
      name: displayName,
      slot: input.slot,
      aspectRatio: input.aspectRatio,
      styleDirectives: input.styleDirectives ?? "",
      negativeDirectives: input.negativeDirectives,
    });

    if (input.id?.trim()) {
      const requested = input.id.trim();
      if (!SKILL_ID_REGEX.test(requested) || requested === "custom") {
        throw new Error("非法的视觉规范标识");
      }
      slug = requested;
    } else {
      slug = toSafeSkillSlug(displayName);
    }

    const description =
      input.description?.trim() ||
      `自定义视觉规范：${displayName}（${IMAGE_SLOT_LABELS[built.slot]} · ${built.aspectRatio}）`;
    markdown = [
      "---",
      `name: ${slug}`,
      `display_name: ${yamlScalar(displayName)}`,
      `description: ${yamlScalar(description)}`,
      "image_skill: true",
      `slot: ${built.slot}`,
      `aspect_ratio: ${built.aspectRatio}`,
      `best_for: ${yamlScalar(`项目规范 · ${IMAGE_SLOT_LABELS[built.slot]}`)}`,
      "managed_by: aitrade",
      "---",
      "",
      `# ${displayName}`,
      "",
      "## Style Directives",
      "",
      built.styleDirectives,
      "",
      "## Negative Directives",
      "",
      built.negativeDirectives,
      "",
    ].join("\n");
  }

  const targetDir = path.resolve(/* turbopackIgnore: true */ skillsRoot, slug);
  if (path.dirname(targetDir) !== skillsRoot) {
    throw new Error("非法的视觉规范目录路径");
  }
  const skillFile = path.join(/* turbopackIgnore: true */ targetDir, "SKILL.md");

  try {
    const existingRaw = await readFile(skillFile, "utf8");
    const existingParsed = parseLocalImageSkill(slug, existingRaw, skillFile, "project");
    if (!existingParsed) {
      throw new Error(`目录 ${slug} 已存在且不是生图 Skill，请更换规范名称`);
    }
  } catch (error) {
    if (!(error instanceof Error && "code" in error && error.code === "ENOENT")) {
      throw error;
    }
  }

  await mkdir(targetDir, { recursive: true });
  await writeFile(skillFile, markdown, "utf8");

  const parsed = parseLocalImageSkill(slug, markdown, skillFile, "project");
  if (!parsed) throw new Error("保存自定义视觉规范失败");
  const styleRefFiles = await listStyleRefFilesInDir(targetDir);
  const isBuiltinOverride = BUILTIN_IMAGE_SKILLS.some((item) => item.id === parsed.id);
  return {
    ...parsed,
    styleRefFiles,
    ...(isBuiltinOverride ? { overridesBuiltin: true } : {}),
  };
}

function guessMimeFromExt(fileName: string): string {
  const lower = fileName.toLowerCase();
  if (lower.endsWith(".png")) return "image/png";
  if (lower.endsWith(".webp")) return "image/webp";
  return "image/jpeg";
}

async function listStyleRefFilesInDir(skillDir: string): Promise<string[]> {
  try {
    const entries = await readdir(path.join(skillDir, "style-refs"), { withFileTypes: true });
    return entries
      .filter((entry) => entry.isFile() && STYLE_REF_FILE_REGEX.test(entry.name))
      .map((entry) => entry.name)
      .sort((a, b) => a.localeCompare(b))
      .slice(0, MAX_STYLE_REF_FILES);
  } catch {
    return [];
  }
}

async function resolveExistingSkillDir(skillId: string, customDir?: string): Promise<string | null> {
  const normalized = skillId.trim();
  if (!SKILL_ID_REGEX.test(normalized) || normalized === "custom") return null;
  for (const { dir } of resolveReadSkillsRoots(customDir)) {
    const skillsRoot = path.resolve(dir);
    const targetDir = path.resolve(skillsRoot, normalized);
    if (path.dirname(targetDir) !== skillsRoot) continue;
    try {
      await readFile(path.join(targetDir, "SKILL.md"), "utf8");
      return targetDir;
    } catch {
      // Try next root
    }
  }
  return null;
}

export async function loadSkillStyleReferenceImages(
  skillId: string,
  customDir?: string,
): Promise<Array<{ bytes: Buffer; mimeType: string; fileName: string }>> {
  const skillDir = await resolveExistingSkillDir(skillId, customDir);
  if (!skillDir) return [];
  const files = await listStyleRefFilesInDir(skillDir);
  const out: Array<{ bytes: Buffer; mimeType: string; fileName: string }> = [];
  for (const fileName of files) {
    const fullPath = path.resolve(skillDir, "style-refs", fileName);
    if (path.dirname(fullPath) !== path.resolve(skillDir, "style-refs")) continue;
    try {
      const bytes = await readFile(fullPath);
      if (bytes.length > 0 && bytes.length <= MAX_STYLE_REF_BYTES) {
        out.push({ bytes, mimeType: guessMimeFromExt(fileName), fileName });
      }
    } catch {
      // Skip unreadable file
    }
  }
  return out;
}

export async function readSkillStyleReferenceImage(
  skillId: string,
  fileName: string,
  customDir?: string,
): Promise<{ bytes: Buffer; mimeType: string; fileName: string } | null> {
  const safeFile = fileName.trim();
  if (!STYLE_REF_FILE_REGEX.test(safeFile)) return null;
  const skillDir = await resolveExistingSkillDir(skillId, customDir);
  if (!skillDir) return null;
  const styleDir = path.resolve(skillDir, "style-refs");
  const fullPath = path.resolve(styleDir, safeFile);
  if (path.dirname(fullPath) !== styleDir) return null;
  try {
    const bytes = await readFile(fullPath);
    return { bytes, mimeType: guessMimeFromExt(safeFile), fileName: safeFile };
  } catch {
    return null;
  }
}

export async function saveSkillStyleReferenceImage(
  input: { skillId: string; bytes: Buffer; mimeType: string; originalName: string },
  customDir?: string,
): Promise<{ skill: ImageSkillDefinition; fileName: string }> {
  const skillId = input.skillId.trim();
  if (!SKILL_ID_REGEX.test(skillId) || skillId === "custom") {
    throw new Error("请先选择一个已保存或内置视觉规范后再上传风格样片");
  }
  if (input.bytes.length === 0 || input.bytes.length > MAX_STYLE_REF_BYTES) {
    throw new Error("风格参考样片大小须在 1 字节至 8 MB 之间");
  }

  const allSkills = await listAvailableImageSkills(customDir);
  const current = allSkills.find((item) => item.id === skillId);
  if (!current) throw new Error("未找到对应的视觉规范");

  // 若目标规范尚未落盘到项目写入目录（如内置规范或用户全局规范），先在项目目录物化覆盖副本
  const writeRoot = path.resolve(resolveWriteSkillsRoot(customDir));
  const targetDir = path.resolve(writeRoot, skillId);
  if (path.dirname(targetDir) !== writeRoot) throw new Error("非法的视觉规范目录路径");
  try {
    await readFile(path.join(targetDir, "SKILL.md"), "utf8");
  } catch {
    await saveLocalImageSkill(
      {
        id: skillId,
        name: current.name,
        description: current.description,
        slot: current.slot,
        aspectRatio: current.aspectRatio,
        rawMarkdown: current.rawMarkdown || serializeBuiltinSkillMarkdown(current),
      },
      customDir,
    );
  }

  const existingFiles = await listStyleRefFilesInDir(targetDir);
  if (existingFiles.length >= MAX_STYLE_REF_FILES) {
    throw new Error(`单个视觉规范最多挂载 ${MAX_STYLE_REF_FILES} 张风格参考样片，请先移除旧样片`);
  }

  const ext =
    input.mimeType === "image/png" ? "png" : input.mimeType === "image/webp" ? "webp" : "jpg";
  const rawBase = input.originalName
    .replace(/\.[^.]+$/, "")
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 32);
  const hash = createHash("sha1").update(input.bytes).digest("hex").slice(0, 6);
  const fileName = `${rawBase || "style-ref"}-${hash}.${ext}`;

  const styleDir = path.join(targetDir, "style-refs");
  await mkdir(styleDir, { recursive: true });
  await writeFile(path.join(styleDir, fileName), input.bytes);

  const refreshed = await getImageSkillById(skillId, customDir);
  return { skill: refreshed, fileName };
}

export async function deleteSkillStyleReferenceImage(
  skillId: string,
  fileName: string,
  customDir?: string,
): Promise<ImageSkillDefinition> {
  const safeFile = fileName.trim();
  if (!STYLE_REF_FILE_REGEX.test(safeFile)) {
    throw new Error("非法的风格样片文件名");
  }
  const skillDir = await resolveExistingSkillDir(skillId, customDir);
  if (!skillDir) throw new Error("未找到对应的本地视觉规范");
  const styleDir = path.resolve(skillDir, "style-refs");
  const fullPath = path.resolve(styleDir, safeFile);
  if (path.dirname(fullPath) !== styleDir) throw new Error("非法的风格样片路径");
  await rm(fullPath, { force: true });
  return getImageSkillById(skillId, customDir);
}

export async function appendImageSkillEvolution(
  input: { skillId: string; lesson: string; date?: string },
  customDir?: string,
): Promise<ImageSkillDefinition> {
  const skillId = input.skillId.trim();
  if (!SKILL_ID_REGEX.test(skillId) || skillId === "custom") {
    throw new Error("请先选择一个已保存或内置的视觉规范，再沉淀迭代修正");
  }
  const cleanLesson = input.lesson
    .replace(/\r?\n+/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 500);
  if (!cleanLesson) {
    throw new Error("请填写要沉淀的修正规则内容");
  }

  const allSkills = await listAvailableImageSkills(customDir);
  const current = allSkills.find((item) => item.id === skillId);
  if (!current) {
    throw new Error("未找到对应的视觉规范");
  }

  const baseRaw = (current.rawMarkdown || serializeBuiltinSkillMarkdown(current)).replace(/\r\n/g, "\n").trimEnd();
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
    const nextLines = [...lines.slice(0, insertAt), entryLine, ...lines.slice(insertAt)];
    updatedRaw = nextLines.join("\n");
  } else {
    updatedRaw = `${baseRaw}\n\n## 迭代修正\n\n${entryLine}`;
  }

  return saveLocalImageSkill(
    {
      id: skillId,
      name: current.name,
      description: current.description,
      slot: current.slot,
      aspectRatio: current.aspectRatio,
      rawMarkdown: updatedRaw,
    },
    customDir,
  );
}

export async function deleteLocalImageSkill(skillId: string, customDir?: string): Promise<void> {
  const normalized = skillId.trim();
  if (!SKILL_ID_REGEX.test(normalized)) {
    throw new Error("非法的视觉规范标识");
  }
  if (normalized === "custom") {
    throw new Error("内置视觉规范不可删除");
  }

  const roots = resolveReadSkillsRoots(customDir);
  let matchedDir: string | null = null;
  let matchedRaw = "";
  let matchedFile = "";

  for (const { dir } of roots) {
    const skillsRoot = path.resolve(/* turbopackIgnore: true */ dir);
    const targetDir = path.resolve(/* turbopackIgnore: true */ skillsRoot, normalized);
    if (path.dirname(targetDir) !== skillsRoot) {
      throw new Error("非法的视觉规范目录路径");
    }
    const skillFile = path.join(/* turbopackIgnore: true */ targetDir, "SKILL.md");
    try {
      matchedRaw = await readFile(skillFile, "utf8");
      matchedDir = targetDir;
      matchedFile = skillFile;
      break;
    } catch {
      // Try next root
    }
  }

  if (!matchedDir) {
    if (BUILTIN_IMAGE_SKILLS.some((item) => item.id === normalized)) {
      throw new Error("内置视觉规范不可删除");
    }
    throw new Error("未找到要删除的本地视觉规范");
  }

  const parsed = parseLocalImageSkill(normalized, matchedRaw, matchedFile, "project");
  if (!parsed) {
    throw new Error("只能删除带有生图标识的本地规范");
  }

  await rm(matchedDir, { recursive: true, force: true });
}

async function loadLocalImageSkills(customDir?: string): Promise<ImageSkillDefinition[]> {
  const roots = resolveReadSkillsRoots(customDir);
  const discovered: ImageSkillDefinition[] = [];
  const seenIds = new Set<string>();

  for (const { dir, scope } of roots) {
    let entries;
    try {
      entries = await readdir(/* turbopackIgnore: true */ dir, { withFileTypes: true });
    } catch {
      continue;
    }

    const fromRoot: ImageSkillDefinition[] = [];
    for (const entry of entries) {
      if (!entry.isDirectory() && !entry.isSymbolicLink()) continue;
      const skillFile = path.join(/* turbopackIgnore: true */ dir, entry.name, "SKILL.md");
      try {
        const raw = await readFile(skillFile, "utf8");
        const parsed = parseLocalImageSkill(entry.name, raw, skillFile, scope);
        if (parsed && !seenIds.has(parsed.id)) {
          const styleRefFiles = await listStyleRefFilesInDir(path.join(/* turbopackIgnore: true */ dir, entry.name));
          seenIds.add(parsed.id);
          fromRoot.push({ ...parsed, styleRefFiles });
        }
      } catch {
        // Ignore folders without a readable SKILL.md
      }
    }
    fromRoot.sort((a, b) => a.id.localeCompare(b.id));
    discovered.push(...fromRoot);
  }

  return discovered;
}

function isRecognizedImageSkillFrontmatter(frontmatter: Record<string, string>): boolean {
  const explicit = String(frontmatter.image_skill ?? "").trim().toLowerCase();
  if (explicit === "true") return true;
  if (explicit === "false") return false;

  const classifier = String(
    frontmatter.kind || frontmatter.domain || frontmatter.category || frontmatter.type || "",
  )
    .trim()
    .toLowerCase();
  if (["image", "image-gen", "image-generation", "visual", "photo", "photography"].includes(classifier)) {
    return true;
  }

  const tags = String(frontmatter.tags ?? "")
    .toLowerCase()
    .split(/[\s,[\]"']+/)
    .filter(Boolean);
  return tags.some((tag) => tag === "image-skill" || tag === "image-generation");
}

function parseLocalImageSkill(
  dirName: string,
  markdown: string,
  sourcePath: string,
  scope: "project" | "user",
): ImageSkillDefinition | null {
  const match = markdown.match(/^---\s*\r?\n([\s\S]*?)\r?\n---\s*(?:\r?\n([\s\S]*))?$/);
  if (!match) return null;
  const frontmatter = parseSimpleFrontmatter(match[1] ?? "");
  if (!isRecognizedImageSkillFrontmatter(frontmatter)) {
    return null;
  }

  const id = (frontmatter.name || dirName).trim();
  const description = (
    frontmatter.description ||
    (scope === "project" ? "来自项目 .agents/skills/ 的生图 Skill" : "来自本地 ~/.agents/skills/ 的生图 Skill")
  ).trim();
  const rawSlot = (frontmatter.slot || "").trim();
  const slot: ImageAssetSlot = isSupportedImageSlot(rawSlot) ? rawSlot : "lifestyle_image";
  const aspectRatio = normalizeAspectRatio(frontmatter.aspect_ratio, "4:5");
  const body = (match[2] ?? "").trim();
  const bodyMarkdown = body.slice(0, MAX_SKILL_MARKDOWN_CHARS);

  const styleSection = extractMarkdownSection(body, /style\s*directives?|视觉规范|拍摄与构图|构图与布光/i, 4000);
  const negativeSection = extractMarkdownSection(body, /negative\s*directives?|禁止|红线|禁区/i, 2000);
  const evolutionNotes = extractEvolutionNotes(body);
  const packSlots = extractPackSlots(body);

  const styleDirectives =
    styleSection ||
    compactBodySnippet(body, 1200) ||
    "Commercial e-commerce product photography with accurate product proportions, natural studio lighting, and clean composition.";
  const negativeDirectives =
    negativeSection ||
    "watermarks, unverified certification badges, garbled text, distorted product parts";

  return {
    id,
    name: frontmatter.display_name?.trim() || `${id}（${scope === "project" ? "项目" : "本机"} Skill）`,
    description,
    slot,
    aspectRatio,
    source: "local",
    scope,
    sourcePath,
    bestFor: frontmatter.best_for?.trim() || `${scope === "project" ? "项目 Skill" : "本机 Skill"} · ${IMAGE_SLOT_LABELS[slot]}`,
    styleDirectives,
    negativeDirectives,
    bodyMarkdown,
    rawMarkdown: markdown.slice(0, MAX_SKILL_MARKDOWN_CHARS),
    evolutionNotes,
    ...(packSlots.length > 0 ? { packSlots } : {}),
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

function extractMarkdownSection(body: string, headingRegex: RegExp, maxChars = 4000): string {
  const lines = body.split(/\r?\n/);
  let capturing = false;
  const collected: string[] = [];

  for (const line of lines) {
    const heading = line.match(/^#{1,4}\s+(.+)$/);
    if (heading) {
      if (capturing) break;
      if (headingRegex.test(heading[1]!)) {
        capturing = true;
      }
      continue;
    }
    if (capturing) collected.push(line.trim());
  }

  return collected.filter(Boolean).join(" ").replace(/\s+/g, " ").slice(0, maxChars);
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

function extractPackSlots(body: string): ImagePackSlotSpec[] {
  const lines = body.split(/\r?\n/);
  let capturing = false;
  const specs: ImagePackSlotSpec[] = [];

  for (const line of lines) {
    const heading = line.match(/^#{1,4}\s+(.+)$/);
    if (heading) {
      if (capturing) break;
      if (PACK_SLOTS_HEADING_REGEX.test(heading[1]!.trim())) {
        capturing = true;
      }
      continue;
    }
    if (!capturing) continue;
    const trimmed = line.trim();
    if (!trimmed) continue;
    const cleaned = trimmed.replace(/^[-*•]\s+/, "").trim();
    const parts = cleaned.split("|").map((p) => p.trim()).filter(Boolean);
    if (parts.length < 2) continue;
    const rawSlot = parts[0]!;
    if (!isSupportedImageSlot(rawSlot)) continue;
    const maybeRatio = parts[1]!;
    const hasExplicitRatio = maybeRatio === "1:1" || maybeRatio === "4:5" || maybeRatio === "16:9";
    const aspectRatio = hasExplicitRatio ? normalizeAspectRatio(maybeRatio, "1:1") : "1:1";
    const label = (hasExplicitRatio ? parts[2] : parts[1]) || IMAGE_SLOT_LABELS[rawSlot];
    const brief = (hasExplicitRatio ? parts.slice(3).join(" | ") : parts.slice(2).join(" | ")) || label;
    specs.push({ slot: rawSlot, aspectRatio, label: label.slice(0, 80), brief: brief.slice(0, 400) });
    if (specs.length >= 7) break;
  }

  return specs;
}

function compactBodySnippet(body: string, maxChars = 1200): string {
  return body
    .replace(/^#{1,6}\s+/gm, "")
    .replace(/\r?\n+/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, maxChars);
}

export function composeImagePrompt(
  skill: ImageSkillDefinition,
  context: ImagePromptContext,
): ComposedImagePrompt {
  const slot = context.slot && isSupportedImageSlot(context.slot) ? context.slot : skill.slot;
  const aspectRatio = normalizeAspectRatio(context.aspectRatio, skill.aspectRatio);
  const productName = context.productName.trim() || "Consumer product";
  const marketplace = (context.marketplace || "US").trim().toUpperCase();
  const painPoints = (context.topPainPoints ?? []).map((item) => item.trim()).filter(Boolean).slice(0, 3);
  const claimsToAvoid = (context.claimsToAvoid ?? "").trim();
  const globalVisualRules = (context.globalVisualRules ?? "").trim();
  const evolutionNotes = (skill.evolutionNotes ?? []).map((item) => item.trim()).filter(Boolean);

  const sections: string[] = [
    `[Skill: ${skill.name} | Slot: ${slot} | Aspect Ratio: ${aspectRatio}]`,
    skill.styleDirectives,
    `Product Subject: ${productName}.`,
  ];

  if (context.hasReferenceImage) {
    sections.push(
      "Reference Anchor Fidelity: Strictly preserve the physical shape, proportions, materials, port layout, buttons, and color from the provided reference image. Only adjust background, lighting, camera angle, and environment context without inventing unverified accessories.",
    );
  } else {
    sections.push(
      "Concept Exploration Mode (No Reference Photo): Generate a clean industrial/product concept visualization suitable for early supplier alignment; avoid fake brand marks.",
    );
  }

  if (context.specifications?.trim()) {
    sections.push(`Verified Specifications & Materials: ${context.specifications.trim()}`);
  }
  if (context.coreDifferentiator?.trim()) {
    sections.push(`Visual Differentiator to Emphasize: ${context.coreDifferentiator.trim()}`);
  }
  if (context.targetCustomer?.trim()) {
    sections.push(`Target Buyer Context (${marketplace} market): ${context.targetCustomer.trim()}`);
  }
  if (slot === "packaging_image" && context.packageContents?.trim()) {
    sections.push(`Exact Included Items to Display: ${context.packageContents.trim()}`);
  }
  if (painPoints.length > 0 && (slot === "feature_image" || slot === "lifestyle_image")) {
    sections.push(`Competitor Pain Points Visually Addressed: ${painPoints.join("; ")}`);
  }
  if (evolutionNotes.length > 0) {
    sections.push(`Accumulated Skill Corrections (Strictly Follow): ${evolutionNotes.slice(-6).join("; ")}`);
  }
  if (globalVisualRules) {
    sections.push(`Global Visual Red-Lines (Mandatory): ${compactBodySnippet(globalVisualRules, 800)}`);
  }
  if (context.customInstruction?.trim()) {
    sections.push(`Additional Art Direction: ${context.customInstruction.trim()}`);
  }

  const negativeParts = [skill.negativeDirectives];
  if (claimsToAvoid) {
    negativeParts.push(`forbidden claims or badges: ${claimsToAvoid}`);
  }

  const complianceNotes: string[] = [
    context.hasReferenceImage
      ? "已绑定参考底图：要求模型锁定实物轮廓、比例与接口，避免结构变形。"
      : "未选参考底图（纯文生图概念模式）：生成图仅作概念/构图参考，不可直接充当真实大货图。",
    `已注入「${skill.name}」构图约束（目标槽位：${IMAGE_SLOT_LABELS[slot]}，比例 ${aspectRatio}）。`,
  ];
  if (claimsToAvoid) {
    complianceNotes.push(`已将商品定义中的禁用声明（${claimsToAvoid.slice(0, 60)}）自动转为画面负向约束。`);
  }
  if (painPoints.length > 0 && (slot === "feature_image" || slot === "lifestyle_image")) {
    complianceNotes.push(`已带入竞品差评痛点（${painPoints.length} 项）引导画面卖点表现。`);
  }
  if (evolutionNotes.length > 0) {
    complianceNotes.push(`已叠加该 Skill 沉淀的 ${evolutionNotes.length} 条迭代修正规则。`);
  }
  if (globalVisualRules) {
    complianceNotes.push("已注入项目全局视觉红线（.agents/rules/visual-rules.md）。");
  }
  const styleRefCount = context.styleRefCount ?? skill.styleRefFiles?.length ?? 0;
  if (styleRefCount > 0) {
    complianceNotes.push(`已挂载 ${styleRefCount} 张 Skill 风格参考样片（双参考模式：产品锚点锁外形 + 样片锁光影构图）。`);
  }

  return {
    skillId: skill.id,
    skillName: skill.name,
    slot,
    aspectRatio,
    prompt: sections.join("\n"),
    negativePrompt: negativeParts.filter(Boolean).join(", "),
    complianceNotes,
  };
}

/**
 * 套图编排规划：若 Skill 声明了 `## 套图槽位` / `## Pack Slots` 则按其槽位序列展开，
 * 否则按标准亚马逊 4 槽套图（主图 + 卖点留白 + 场景 + 全家福）批量编译，保持同套色调与规范一致。
 */
export function composeImagePackPrompts(
  skill: ImageSkillDefinition,
  context: Omit<ImagePromptContext, "slot" | "aspectRatio">,
): ComposedImagePackItem[] {
  const slots = skill.packSlots && skill.packSlots.length > 0 ? skill.packSlots : DEFAULT_PACK_SLOTS;
  return slots.map((spec, index) => {
    const mergedInstruction = [spec.brief, context.customInstruction?.trim()].filter(Boolean).join(" ");
    const composed = composeImagePrompt(skill, {
      ...context,
      slot: spec.slot,
      aspectRatio: spec.aspectRatio,
      customInstruction: mergedInstruction,
    });
    return {
      index: index + 1,
      label: spec.label,
      brief: spec.brief,
      composed,
    };
  });
}
