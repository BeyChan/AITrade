import { ApiInputError, apiError, readJsonObject, stringField } from "@/lib/api-http";
import { getAppMode } from "@/lib/app-mode";
import { recordAuditLog } from "@/lib/audit-logs";
import {
  appendDomainSkillEvolution,
  deleteLocalDomainSkill,
  listAvailableDomainSkills,
  readGlobalIronRules,
  resolveProjectSkillsRoot,
  saveGlobalIronRules,
  saveLocalDomainSkill,
} from "@/lib/domain-skills";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET() {
  const [skills, ironRules] = await Promise.all([
    listAvailableDomainSkills(),
    readGlobalIronRules(),
  ]);
  return Response.json({
    skills,
    ironRules,
    projectSkillsDir: resolveProjectSkillsRoot(),
  });
}

export async function POST(request: Request) {
  const mode = await getAppMode();
  try {
    const body = await readJsonObject(request);
    const action = stringField(body, "action", { maxLength: 32 }) || "save_skill";

    if (action === "save_iron_rules") {
      const content = stringField(body, "content", { maxLength: 12000 });
      const ironRules = await saveGlobalIronRules(content);
      await recordAuditLog({
        mode,
        actor: "本地操作员",
        action: "domain_skill.rules_saved",
        entityType: "domain_skill",
        entityId: "iron-rules",
        details: { chars: ironRules.length },
      }).catch(() => {});
      return Response.json({ ironRules });
    }

    if (action === "append_evolution") {
      const skillId = stringField(body, "skillId", { required: true, maxLength: 80 });
      const lesson = stringField(body, "lesson", { required: true, maxLength: 500 });
      const skill = await appendDomainSkillEvolution({ skillId, lesson });
      const skills = await listAvailableDomainSkills();
      await recordAuditLog({
        mode,
        actor: "本地操作员",
        action: "domain_skill.evolved",
        entityType: "domain_skill",
        entityId: skill.id,
        details: { name: skill.name, lesson: lesson.slice(0, 120) },
      }).catch(() => {});
      return Response.json({ skill, skills });
    }

    const rawMarkdown = stringField(body, "rawMarkdown", { required: true, maxLength: 16000 });
    const id = stringField(body, "id", { maxLength: 80 });
    const name = stringField(body, "name", { maxLength: 80 });
    const domain = stringField(body, "domain", { maxLength: 32 });
    const description = stringField(body, "description", { maxLength: 300 });

    const skill = await saveLocalDomainSkill({
      id: id || undefined,
      name: name || undefined,
      domain: domain || undefined,
      description: description || undefined,
      rawMarkdown,
    });
    const skills = await listAvailableDomainSkills();
    await recordAuditLog({
      mode,
      actor: "本地操作员",
      action: "domain_skill.saved",
      entityType: "domain_skill",
      entityId: skill.id,
      details: { name: skill.name, domain: skill.domain },
    }).catch(() => {});
    return Response.json({ skill, skills });
  } catch (error) {
    if (error instanceof ApiInputError) return apiError(error);
    return Response.json(
      { error: error instanceof Error ? error.message : "保存业务 Skill 失败" },
      { status: 400 },
    );
  }
}

export async function DELETE(request: Request) {
  const mode = await getAppMode();
  try {
    const url = new URL(request.url);
    const id = (url.searchParams.get("id") ?? "").trim();
    if (!id) throw new ApiInputError("缺少要删除的业务 Skill ID", 400);

    await deleteLocalDomainSkill(id);
    await recordAuditLog({
      mode,
      actor: "本地操作员",
      action: "domain_skill.deleted",
      entityType: "domain_skill",
      entityId: id,
    }).catch(() => {});
    const skills = await listAvailableDomainSkills();
    return Response.json({ deletedId: id, skills });
  } catch (error) {
    if (error instanceof ApiInputError) return apiError(error);
    return Response.json(
      { error: error instanceof Error ? error.message : "删除业务 Skill 失败" },
      { status: 400 },
    );
  }
}
