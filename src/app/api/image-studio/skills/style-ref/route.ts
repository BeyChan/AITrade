import { getAppMode } from "@/lib/app-mode";
import { recordAuditLog } from "@/lib/audit-logs";
import {
  deleteSkillStyleReferenceImage,
  listAvailableImageSkills,
  readSkillStyleReferenceImage,
  saveSkillStyleReferenceImage,
} from "@/lib/image-skills";
import { detectImageType } from "@/lib/storage";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const url = new URL(request.url);
  const skillId = (url.searchParams.get("skillId") ?? "").trim();
  const file = (url.searchParams.get("file") ?? "").trim();
  const found = await readSkillStyleReferenceImage(skillId, file);
  if (!found) {
    return Response.json({ error: "未找到风格参考样片" }, { status: 404 });
  }
  return new Response(new Uint8Array(found.bytes), {
    status: 200,
    headers: {
      "Content-Type": found.mimeType,
      "Cache-Control": "private, max-age=300",
    },
  });
}

export async function POST(request: Request) {
  const mode = await getAppMode();
  try {
    const formData = await request.formData();
    const skillId = String(formData.get("skillId") ?? "").trim();
    const file = formData.get("file");
    if (!(file instanceof File) || file.size === 0) {
      return Response.json({ error: "请选择要上传的风格参考样片" }, { status: 400 });
    }
    const bytes = Buffer.from(await file.arrayBuffer());
    const detected = detectImageType(bytes);
    if (!detected) {
      return Response.json({ error: "风格样片仅支持真实 JPG、PNG 或 WebP 图片" }, { status: 400 });
    }
    const { skill, fileName } = await saveSkillStyleReferenceImage({
      skillId,
      bytes,
      mimeType: detected.mimeType,
      originalName: file.name || `style-ref.${detected.extension}`,
    });
    const skills = await listAvailableImageSkills();
    await recordAuditLog({
      mode,
      actor: "本地操作员",
      action: "image_skill.saved",
      entityType: "image_skill",
      entityId: skill.id,
      details: { mode: "style_ref_uploaded", fileName },
    }).catch(() => {});
    return Response.json({ skill, skills, fileName });
  } catch (error) {
    return Response.json(
      { error: error instanceof Error ? error.message : "上传风格样片失败" },
      { status: 400 },
    );
  }
}

export async function DELETE(request: Request) {
  try {
    const url = new URL(request.url);
    const skillId = (url.searchParams.get("skillId") ?? "").trim();
    const file = (url.searchParams.get("file") ?? "").trim();
    const skill = await deleteSkillStyleReferenceImage(skillId, file);
    const skills = await listAvailableImageSkills();
    return Response.json({ skill, skills, deletedFile: file });
  } catch (error) {
    return Response.json(
      { error: error instanceof Error ? error.message : "移除风格样片失败" },
      { status: 400 },
    );
  }
}
