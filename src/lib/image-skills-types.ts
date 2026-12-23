export const SUPPORTED_IMAGE_ASSET_TYPES = [
  "main_image",
  "lifestyle_image",
  "feature_image",
  "packaging_image",
  "reference_image",
] as const;

export type ImageAssetSlot = (typeof SUPPORTED_IMAGE_ASSET_TYPES)[number];
export type ImageAspectRatio = "1:1" | "4:5" | "16:9";

export const IMAGE_SLOT_LABELS: Record<ImageAssetSlot, string> = {
  main_image: "纯白底主图",
  lifestyle_image: "使用场景图",
  feature_image: "卖点/细节图",
  packaging_image: "包装全家福",
  reference_image: "实拍参考底图",
};

export type ImageSkillScope = "builtin" | "project" | "user" | "custom";

export type ImagePackSlotSpec = {
  slot: ImageAssetSlot;
  aspectRatio: ImageAspectRatio;
  label: string;
  brief: string;
};

export type ImageSkillDefinition = {
  id: string;
  name: string;
  description: string;
  slot: ImageAssetSlot;
  aspectRatio: ImageAspectRatio;
  source: "builtin" | "local" | "custom";
  scope?: ImageSkillScope;
  overridesBuiltin?: boolean;
  sourcePath?: string;
  bestFor: string;
  styleDirectives: string;
  negativeDirectives: string;
  /** 完整 SKILL.md 正文（不截断 500 字），供文本模型作为完整艺术总监手册编译提示词 */
  bodyMarkdown?: string;
  /** 原始完整 SKILL.md 文件文本，供 UI 查看与编辑 */
  rawMarkdown?: string;
  /** 从「迭代修正 / 进化沉淀规则」提取的历史纠偏条目 */
  evolutionNotes?: string[];
  /** Skill 目录 style-refs/ 下的风格参考样片文件名（最多 3 张） */
  styleRefFiles?: string[];
  /** 可选：套图编排型 Skill 声明的多槽位生成序列 */
  packSlots?: ImagePackSlotSpec[];
};

export type ImagePromptContext = {
  productName: string;
  targetCustomer?: string;
  coreDifferentiator?: string;
  specifications?: string;
  packageContents?: string;
  claimsToAvoid?: string;
  marketplace?: string;
  topPainPoints?: string[];
  hasReferenceImage: boolean;
  customInstruction?: string;
  slot?: ImageAssetSlot;
  aspectRatio?: ImageAspectRatio;
  /** 可选：来自 .agents/rules/visual-rules.md 的全局视觉红线 */
  globalVisualRules?: string;
  /** 可选：该 Skill 已挂载的风格参考样片数量，用于补充合规提示 */
  styleRefCount?: number;
};

export type ComposedImagePackItem = {
  index: number;
  label: string;
  brief: string;
  composed: ComposedImagePrompt;
};

export type ComposedImagePrompt = {
  skillId: string;
  skillName: string;
  slot: ImageAssetSlot;
  aspectRatio: ImageAspectRatio;
  prompt: string;
  negativePrompt: string;
  complianceNotes: string[];
};

export function isSupportedImageSlot(value: string): value is ImageAssetSlot {
  return (SUPPORTED_IMAGE_ASSET_TYPES as readonly string[]).includes(value);
}

export function normalizeAspectRatio(value: string | undefined, fallback: ImageAspectRatio = "1:1"): ImageAspectRatio {
  if (value === "1:1" || value === "4:5" || value === "16:9") return value;
  return fallback;
}
