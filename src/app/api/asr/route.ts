import { NextRequest, NextResponse } from "next/server";
import { ASRClient, Config, HeaderUtils } from "coze-coding-dev-sdk";
import { requireSession } from "@/lib/require-session";

export const runtime = "nodejs";

export async function POST(request: NextRequest) {
  const unauthorized = await requireSession(request);
  if (unauthorized) return unauthorized;

  let audioData: string | null = null;

  // 支持两种输入格式：FormData（前端录音）和 JSON
  const contentType = request.headers.get("content-type") || "";

  if (contentType.includes("multipart/form-data")) {
    // 前端发送 FormData 格式
    try {
      const formData = await request.formData();
      const audioFile = formData.get("audio") as File | null;
      if (!audioFile) {
        return NextResponse.json({ error: "音频文件不能为空" }, { status: 400 });
      }
      // 将 File 转为 base64
      const buffer = Buffer.from(await audioFile.arrayBuffer());
      audioData = buffer.toString("base64");
    } catch (e) {
      return NextResponse.json({ error: "解析 FormData 失败" }, { status: 400 });
    }
  } else {
    // JSON 格式
    try {
      const body = await request.json();
      audioData = body.audioData;
    } catch (e) {
      return NextResponse.json({ error: "无效的请求格式" }, { status: 400 });
    }
  }

  if (!audioData) {
    return NextResponse.json({ error: "音频数据不能为空" }, { status: 400 });
  }

  const customHeaders = HeaderUtils.extractForwardHeaders(request.headers);
  const config = new Config();
  const client = new ASRClient(config, customHeaders);

  try {
    const result = await client.recognize({
      uid: "teacher-user",
      base64Data: audioData,
    });

    return NextResponse.json({
      success: true,
      text: result.text,
    });
  } catch (error) {
    const errorMessage = error instanceof Error ? error.message : "Unknown error";
    console.error("[ASR] 识别失败:", errorMessage);
    return NextResponse.json({ success: false, error: errorMessage, text: "" }, { status: 200 });
  }
}
