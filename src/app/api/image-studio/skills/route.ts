import { ApiInputError, apiError, readJsonObject, stringField } from "@/lib/api-http";
import { getAppMode } from "@/lib/app-mode";
import { recordAuditLog } from "@/lib/audit-logs";
import {
  appendImageSkillEvolution,
  deleteLocalImageSkill,
  listAvailableImageSkills,
  readGlobalVisualRules,
  resolveProjectImageSkillsRoot,
  saveGlobalVisualRules,
  saveLocalImageSkill,
} from "@/lib/image-skills";


export async function GET() {
  const [skills, visualRules] = await Promise.all([
    listAvailableImageSkills(),
    readGlobalVisualRules(),
  ]);
  return Response.json({
    skills,
    visualRules,
    projectSkillsDir: resolveProjectImageSkillsRoot(),
  });
}

export async function POST(request: Request) {
  const mode = await getAppMode();
  try {
    const body = await readJsonObject(request);
    const action = stringField(body, "action", { maxLength: 32 }) || "save";

    if (action === "save_visual_rules") {
      const content = stringField(body, "content", { maxLength: 12000 });
      const visualRules = await saveGlobalVisualRules(content);
      await recordAuditLog({
        mode,
        actor: "本地操作员",
        action: "image_skill.rules_saved",
        entityType: "image_skill",
        entityId: "visual-rules",
        details: { chars: visualRules.length },
      }).catch(() => {});
      return Response.json({ visualRules });
    }

    if (action === "append_evolution") {
      const skillId = stringField(body, "skillId", { required: true, maxLength: 80 });
      const lesson = stringField(body, "lesson", { required: true, maxLength: 500 });
      const skill = await appendImageSkillEvolution({ skillId, lesson });
      const skills = await listAvailableImageSkills();
      await recordAuditLog({
        mode,
        actor: "本地操作员",
        action: "image_skill.evolved",
        entityType: "image_skill",
        entityId: skill.id,
        details: { name: skill.name, lesson: lesson.slice(0, 120) },
      }).catch(() => {});
      return Response.json({ skill, skills });
    }

    const rawMarkdown = stringField(body, "rawMarkdown", { maxLength: 16000 });
    const id = stringField(body, "id", { maxLength: 80 });
    const name = stringField(body, "name", { required: !rawMarkdown, maxLength: 80 });
    const description = stringField(body, "description", { maxLength: 300 });
    const slot = stringField(body, "slot", { maxLength: 40 });
    const aspectRatio = stringField(body, "aspectRatio", { maxLength: 10 });
    const styleDirectives = stringField(body, "styleDirectives", { required: !rawMarkdown, maxLength: 4000 });
    const negativeDirectives = stringField(body, "negativeDirectives", { maxLength: 2000 });

    const skill = await saveLocalImageSkill(
      rawMarkdown
        ? {
            id: id || undefined,
            name: name || undefined,
            description: description || undefined,
            slot: slot || undefined,
            aspectRatio: aspectRatio || undefined,
            rawMarkdown,
          }
        : {
            id: id || undefined,
            name,
            description,
            slot: slot || "lifestyle_image",
            aspectRatio: aspectRatio || "1:1",
            styleDirectives,
            negativeDirectives,
          },
    );
    const skills = await listAvailableImageSkills();

    await recordAuditLog({
      mode,
      actor: "本地操作员",
      action: "image_skill.saved",
      entityType: "image_skill",
      entityId: skill.id,
      details: {
        name: skill.name,
        slot: skill.slot,
        aspectRatio: skill.aspectRatio,
        mode: rawMarkdown ? "markdown" : "structured",
      },
    }).catch(() => {});

    return Response.json({ skill, skills });
  } catch (error) {
    if (error instanceof ApiInputError) return apiError(error);
    return Response.json(
      { error: error instanceof Error ? error.message : "保存视觉规范失败" },
      { status: 400 },
    );
  }
}

export async function DELETE(request: Request) {
  const mode = await getAppMode();
  try {
    const url = new URL(request.url);
    const id = (url.searchParams.get("id") ?? "").trim();
    if (!id) {
      throw new ApiInputError("缺少要删除的规范 ID", 400);
    }

    await deleteLocalImageSkill(id);
    await recordAuditLog({
      mode,
      actor: "本地操作员",
      action: "image_skill.deleted",
      entityType: "image_skill",
      entityId: id,
    }).catch(() => {});
    const skills = await listAvailableImageSkills();
    return Response.json({ deletedId: id, skills });
  } catch (error) {
    if (error instanceof ApiInputError) return apiError(error);
    return Response.json(
      { error: error instanceof Error ? error.message : "删除本地规范失败" },
      { status: 400 },
    );
  }
}
