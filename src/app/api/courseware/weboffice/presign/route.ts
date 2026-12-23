import { NextRequest, NextResponse } from "next/server";
import { getSessionUser } from "@/lib/supabase-auth";
import { checkPresentationFile } from "@/lib/math/classroom-presentation";
import {
  createPresignedOssPutUrl,
  getAliyunWebofficeConfig,
} from "@/lib/math/aliyun-weboffice";

export const runtime = "nodejs";

interface PresignRequestBody {
  fileName?: string;
  fileSize?: number;
}

export async function POST(request: NextRequest): Promise<NextResponse> {
  const session = await getSessionUser(request.cookies);
  if (!session) {
    return NextResponse.json({ error: "未登录或会话已过期" }, { status: 401 });
  }

  const config = getAliyunWebofficeConfig();
  if (!config) {
    return NextResponse.json(
      { error: "未配置阿里云 OSS 与 IMM WebOffice 环境变量", enabled: false },
      { status: 503 },
    );
  }

  let body: PresignRequestBody;
  try {
    body = (await request.json()) as PresignRequestBody;
  } catch {
    return NextResponse.json({ error: "无效的课件上传请求参数" }, { status: 400 });
  }

  const fileName = typeof body.fileName === "string" ? body.fileName.trim() : "";
  const fileSize = typeof body.fileSize === "number" ? body.fileSize : 0;

  let format: ReturnType<typeof checkPresentationFile>;
  try {
    format = checkPresentationFile({ name: fileName, size: fileSize });
  } catch (cause) {
    return NextResponse.json(
      { error: cause instanceof Error ? cause.message : "课件格式不受支持" },
      { status: 400 },
    );
  }

  const presigned = createPresignedOssPutUrl(config, fileName);
  return NextResponse.json({
    enabled: true,
    format,
    uploadUrl: presigned.uploadUrl,
    objectKey: presigned.objectKey,
    contentType: presigned.contentType,
    expiresAt: presigned.expiresAt,
  });
}
