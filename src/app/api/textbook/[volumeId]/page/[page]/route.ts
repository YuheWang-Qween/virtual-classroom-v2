import { readFile } from "node:fs/promises";
import { createReadStream } from "node:fs";
import { Readable } from "node:stream";
import { NextRequest } from "next/server";
import { requireSession } from "@/lib/require-session";
import { TEXTBOOK_FILES } from "@/lib/math/textbook-pages";
import { ensureTextbookPage, getTextbookTotalPages } from "@/lib/textbook-split";

export const runtime = "nodejs";

// ============================================================
// 电子课本单页：GET /api/textbook/[volumeId]/page/[page]
// 登录后按页加载（几百 KB），翻页秒开；单页内容不变，可长缓存
// ============================================================

export async function GET(
  req: NextRequest,
  { params }: { params: Promise<{ volumeId: string; page: string }> },
) {
  const unauthorized = await requireSession(req);
  if (unauthorized) return unauthorized;

  const { volumeId, page: pageParam } = await params;
  const file = TEXTBOOK_FILES[volumeId];
  if (!file) return Response.json({ error: "未找到该册电子课本" }, { status: 404 });

  const page = Number.parseInt(pageParam, 10);
  if (!Number.isFinite(page) || page < 1 || page > 500) {
    return Response.json({ error: "页码不合法" }, { status: 400 });
  }

  let filePath: string;
  let totalPages: number;
  try {
    totalPages = await getTextbookTotalPages(volumeId);
    if (page > totalPages) {
      return Response.json({ error: `页码超出范围（1-${totalPages}）` }, { status: 404 });
    }
    filePath = await ensureTextbookPage(volumeId, page);
  } catch {
    return Response.json({ error: "教材页面生成失败" }, { status: 500 });
  }

  const size = (await readFile(filePath)).byteLength;
  const headers: Record<string, string> = {
    "Content-Type": "application/pdf",
    "Content-Length": String(size),
    "Cache-Control": "private, max-age=86400",
    "X-Content-Type-Options": "nosniff",
    "X-Total-Pages": String(totalPages),
  };

  // 支持 Range（阅读器预取/断点续读）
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
      headers: { ...headers, "Content-Range": `bytes ${start}-${end}/${size}`, "Content-Length": String(end - start + 1) },
    });
  }

  const stream = Readable.toWeb(createReadStream(filePath)) as ReadableStream;
  return new Response(stream, { status: 200, headers });
}
