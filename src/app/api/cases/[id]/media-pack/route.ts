import { NextResponse } from "next/server";
import { getAppMode } from "@/lib/app-mode";
import { recordAuditLog } from "@/lib/audit-logs";
import { prepareMediaPack } from "@/lib/media-pack";

export async function GET(
  _request: Request,
  context: { params: Promise<{ id: string }> },
) {
  try {
    const mode = await getAppMode();
    const { id } = await context.params;
    const result = await prepareMediaPack(id, mode);
    if (!result.allowed) {
      const { gate } = result;
      return NextResponse.json({ error: gate.error, code: gate.code }, { status: gate.status });
    }
    const { pack } = result;
    await recordAuditLog({
      mode,
      actor: "本机用户",
      action: "case.media_pack_exported",
      entityType: "product_case",
      entityId: pack.caseId,
      details: {
        filename: pack.filename,
        imageCount: pack.imageCount,
        videoCount: pack.videoCount,
      },
    }).catch(() => undefined);

    return new NextResponse(new Uint8Array(pack.buffer), {
      status: 200,
      headers: {
        "Content-Type": "application/zip",
        "Content-Disposition": `attachment; filename*=UTF-8''${encodeURIComponent(pack.filename)}`,
        "Cache-Control": "no-store",
      },
    });
  } catch (error) {
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "打包素材失败" },
      { status: 500 },
    );
  }
}
