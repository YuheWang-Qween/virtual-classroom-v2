import { NextRequest, NextResponse } from "next/server";
import { getSessionUser } from "@/lib/supabase-auth";
import { checkPresentationFile } from "@/lib/math/classroom-presentation";
import {
  generateAliyunWebofficeToken,
  getAliyunWebofficeConfig,
  isAliyunWebofficeConfigured,
  uploadCoursewareToOss,
} from "@/lib/math/aliyun-weboffice";

export const runtime = "nodejs";

export async function GET(request: NextRequest): Promise<NextResponse> {
  const session = await getSessionUser(request.cookies);
  if (!session) {
    return NextResponse.json({ error: "未登录或会话已过期" }, { status: 401 });
  }
  return NextResponse.json({
    enabled: isAliyunWebofficeConfigured(),
  });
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

  let file: File | null = null;
  try {
    const formData = await request.formData();
    const entry = formData.get("file");
    if (entry instanceof File) {
      file = entry;
    }
  } catch {
    return NextResponse.json({ error: "课件上传请求格式无效" }, { status: 400 });
  }

  if (!file) {
    return NextResponse.json({ error: "请选择需要上传的课件文件" }, { status: 400 });
  }

  let format: ReturnType<typeof checkPresentationFile>;
  try {
    format = checkPresentationFile({ name: file.name, size: file.size });
  } catch (cause) {
    return NextResponse.json(
      { error: cause instanceof Error ? cause.message : "课件格式不受支持" },
      { status: 400 },
    );
  }

  try {
    const bytes = new Uint8Array(await file.arrayBuffer());
    const { sourceUri } = await uploadCoursewareToOss(config, file.name, bytes);
    const tokenBundle = await generateAliyunWebofficeToken(config, {
      sourceUri,
      fileName: file.name,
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
