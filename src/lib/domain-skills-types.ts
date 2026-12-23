export type DomainSkillCategory = "listing" | "competitor" | "copilot";

export type DomainSkillScope = "builtin" | "project" | "user";

export const DOMAIN_SKILL_CATEGORY_LABELS: Record<DomainSkillCategory, string> = {
  listing: "Listing 与反制文案",
  competitor: "竞品研报与红蓝风控",
  copilot: "全站 AI 操盘手",
};

export type DomainSkillDefinition = {
  id: string;
  name: string;
  description: string;
  domain: DomainSkillCategory;
  source: "builtin" | "local";
  scope: DomainSkillScope;
  overridesBuiltin?: boolean;
  sourcePath?: string;
  bodyMarkdown: string;
  rawMarkdown: string;
  evolutionNotes: string[];
};

export function isDomainSkillCategory(value: string): value is DomainSkillCategory {
  return value === "listing" || value === "competitor" || value === "copilot";
}
