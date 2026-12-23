import { NextRequest, NextResponse } from "next/server";
import { getSessionUser } from "@/lib/supabase-auth";
import { checkPresentationFile } from "@/lib/math/classroom-presentation";
import {
  generateAliyunWebofficeToken,
  getAliyunWebofficeConfig,
  isValidCoursewareObjectKey,
} from "@/lib/math/aliyun-weboffice";

export const runtime = "nodejs";

interface TokenRequestBody {
  objectKey?: string;
  fileName?: string;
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

  let body: TokenRequestBody;
  try {
    body = (await request.json()) as TokenRequestBody;
  } catch {
    return NextResponse.json({ error: "无效的预览初始化请求参数" }, { status: 400 });
  }

  const objectKey = typeof body.objectKey === "string" ? body.objectKey.trim() : "";
  const fileName = typeof body.fileName === "string" ? body.fileName.trim() : "";

  if (!isValidCoursewareObjectKey(config, objectKey)) {
    return NextResponse.json({ error: "无效的课件对象路径" }, { status: 400 });
  }

  let format: ReturnType<typeof checkPresentationFile>;
  try {
    format = checkPresentationFile({ name: fileName, size: 1 });
  } catch (cause) {
    return NextResponse.json(
      { error: cause instanceof Error ? cause.message : "课件格式不受支持" },
      { status: 400 },
    );
  }

  try {
    const tokenBundle = await generateAliyunWebofficeToken(config, {
      sourceUri: `oss://${config.ossBucket}/${objectKey}`,
      fileName,
      userId: session.user.id || "teacher",
      userName: session.user.profile.displayName || session.user.email || "授课教师",
    });

    return NextResponse.json({
      enabled: true,
      format,
      ...tokenBundle,
    });
  } catch (cause) {
    const message = cause instanceof Error ? cause.message : "阿里云课件预览初始化失败";
    console.error("[AliyunWebOffice] 初始化失败:", message);
    return NextResponse.json({ error: message }, { status: 502 });
  }
}
