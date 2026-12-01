import { NextResponse } from "next/server";
import { getAppMode } from "@/lib/app-mode";
import { getAutomationArtifact } from "@/lib/automation-artifacts";

export async function GET(
  _request: Request,
  context: { params: Promise<{ id: string }> },
) {
  try {
    const { id } = await context.params;
    const mode = await getAppMode();
    const result = await getAutomationArtifact(id, mode);
    if (!result) {
      return NextResponse.json({ error: "自动化产物不存在或尚未完成" }, { status: 404 });
    }
    return new NextResponse(new Uint8Array(result.bytes), {
      status: 200,
      headers: {
        "Content-Type": result.artifact.mimeType,
        "Content-Disposition": `attachment; filename*=UTF-8''${encodeURIComponent(result.artifact.filename)}`,
        "Cache-Control": "no-store",
      },
    });
  } catch (error) {
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "读取自动化产物失败" },
      { status: 500 },
    );
  }
}
