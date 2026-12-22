import { NextRequest, NextResponse } from "next/server";
import { requireSession } from "@/lib/require-session";
import {
  getAliyunWebofficeConfig,
  refreshAliyunWebofficeToken,
} from "@/lib/math/aliyun-weboffice";

export const runtime = "nodejs";

interface RefreshRequestBody {
  accessToken?: string;
  refreshToken?: string;
}

export async function POST(request: NextRequest): Promise<NextResponse> {
  const unauthorized = await requireSession(request);
  if (unauthorized) return unauthorized;

  const config = getAliyunWebofficeConfig();
  if (!config) {
    return NextResponse.json(
      { error: "未配置阿里云 OSS 与 IMM WebOffice 环境变量" },
      { status: 503 },
    );
  }

  let body: RefreshRequestBody;
  try {
    body = (await request.json()) as RefreshRequestBody;
  } catch {
    return NextResponse.json({ error: "无效的刷新请求参数" }, { status: 400 });
  }

  const accessToken = body.accessToken?.trim() ?? "";
  const refreshToken = body.refreshToken?.trim() ?? "";
  if (!accessToken || !refreshToken) {
    return NextResponse.json({ error: "缺少 AccessToken 或 RefreshToken" }, { status: 400 });
  }

  try {
    const refreshed = await refreshAliyunWebofficeToken(config, {
      accessToken,
      refreshToken,
    });
    return NextResponse.json(refreshed);
  } catch (cause) {
    const message = cause instanceof Error ? cause.message : "刷新 WebOffice 凭证失败";
    console.error("[AliyunWebOffice] 刷新凭证失败:", message);
    return NextResponse.json({ error: message }, { status: 502 });
  }
}
