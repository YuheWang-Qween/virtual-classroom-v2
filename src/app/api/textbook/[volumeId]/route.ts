import { NextRequest } from "next/server";
import { createReadStream } from "node:fs";
import { stat } from "node:fs/promises";
import path from "node:path";
import { Readable } from "node:stream";
import { requireSession } from "@/lib/require-session";
import { TEXTBOOK_FILES } from "@/lib/math/textbook-pages";

export const runtime = "nodejs";

// ============================================================
// 电子课本（教材 PDF）：仅登录用户可读
// 文件放在 content/textbooks/（不在 public/，无法绕过登录直接下载）
// 支持 Range 请求，浏览器 PDF 阅读器可按需加载并跳到指定页（URL 末尾 #page=N）
// ============================================================

const TEXTBOOK_DIR = path.join(process.cwd(), "content", "textbooks");

export async function GET(req: NextRequest, { params }: { params: Promise<{ volumeId: string }> }) {
  const unauthorized = await requireSession(req);
  if (unauthorized) return unauthorized;

  const { volumeId } = await params;
  const file = TEXTBOOK_FILES[volumeId];
  if (!file) return Response.json({ error: "未找到该册电子课本" }, { status: 404 });

  const filePath = path.join(TEXTBOOK_DIR, file.fileName);
  let size: number;
  try {
    size = (await stat(filePath)).size;
  } catch {
    return Response.json({ error: "电子课本文件缺失" }, { status: 404 });
  }

  const baseHeaders: Record<string, string> = {
    "Content-Type": "application/pdf",
    "Accept-Ranges": "bytes",
    // 浏览器内直接打开阅读，不触发下载；文件名仅作显示
    "Content-Disposition": `inline; filename*=UTF-8''${encodeURIComponent(file.title)}.pdf`,
    "Cache-Control": "private, max-age=3600",
    "X-Content-Type-Options": "nosniff",
  };

  const range = req.headers.get("range");
  const match = range?.match(/^bytes=(\d*)-(\d*)$/);
  if (match && (match[1] || match[2])) {
    let start = match[1] ? Number(match[1]) : size - Number(match[2]);
    let end = match[1] && match[2] ? Number(match[2]) : size - 1;
    start = Math.max(0, start);
    end = Math.min(end, size - 1);
    if (start > end) {
      return new Response(null, { status: 416, headers: { "Content-Range": `bytes */${size}` } });
    }
    const stream = Readable.toWeb(createReadStream(filePath, { start, end })) as ReadableStream;
    return new Response(stream, {
      status: 206,
      headers: { ...baseHeaders, "Content-Range": `bytes ${start}-${end}/${size}`, "Content-Length": String(end - start + 1) },
    });
  }

  const stream = Readable.toWeb(createReadStream(filePath)) as ReadableStream;
  return new Response(stream, { status: 200, headers: { ...baseHeaders, "Content-Length": String(size) } });
}
