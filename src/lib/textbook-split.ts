// ============================================================
// 电子课本按页拆分 + 磁盘缓存
//
// 目的：整册教材 PDF 单文件 17~45MB，公网整册加载受带宽限制较慢；
// 将教材按页拆成单页 PDF（每页几百 KB），阅读器翻页时只加载当前页，
// 首次请求实时提取当前页并异步预热整册，之后全部秒开。
//
// 缓存位置：
//   - 开发环境：content/textbooks/pages/（不进 git，见 .gitignore）
//   - 生产环境：/tmp/textbook-pages/（唯一可写目录；进程重启后自动重建）
// ============================================================

import { readFile, writeFile, mkdir } from "node:fs/promises";
import path from "node:path";
import { PDFDocument } from "pdf-lib";
import { TEXTBOOK_FILES } from "@/lib/math/textbook-pages";

const TEXTBOOK_DIR = path.join(process.cwd(), "content", "textbooks");
const CACHE_ROOT =
  process.env.COZE_PROJECT_ENV === "PROD"
    ? path.join("/tmp", "textbook-pages")
    : path.join(TEXTBOOK_DIR, "pages");

/** 正在后台预热整册的进程内锁（防并发重复解析） */
const prewarming = new Set<string>();

/** 已解析的页数缓存（进程内，避免重复读取 manifest） */
const totalPagesCache = new Map<string, number>();

function volumeDir(volumeId: string): string {
  return path.join(CACHE_ROOT, volumeId);
}

function pageFilePath(volumeId: string, page: number): string {
  return path.join(volumeDir(volumeId), `p${String(page).padStart(3, "0")}.pdf`);
}

function manifestPath(volumeId: string): string {
  return path.join(volumeDir(volumeId), "manifest.json");
}

interface VolumeManifest {
  totalPages: number;
}

async function readManifest(volumeId: string): Promise<VolumeManifest | null> {
  try {
    const raw = await readFile(manifestPath(volumeId), "utf8");
    const parsed = JSON.parse(raw) as VolumeManifest;
    if (typeof parsed.totalPages === "number" && parsed.totalPages > 0) return parsed;
    return null;
  } catch {
    return null;
  }
}

/** 解析整册 PDF，返回 PDFDocument 与总页数 */
async function loadVolume(volumeId: string): Promise<{ doc: PDFDocument; totalPages: number }> {
  const file = TEXTBOOK_FILES[volumeId];
  if (!file) throw new Error("未找到该册电子课本");
  const bytes = await readFile(path.join(TEXTBOOK_DIR, file.fileName));
  const doc = await PDFDocument.load(bytes, { ignoreEncryption: true, updateMetadata: false });
  return { doc, totalPages: doc.getPageCount() };
}

/** 获取整册总页数（优先读缓存 manifest，其次解析原册） */
export async function getTextbookTotalPages(volumeId: string): Promise<number> {
  const cached = totalPagesCache.get(volumeId);
  if (cached) return cached;
  const manifest = await readManifest(volumeId);
  if (manifest) {
    totalPagesCache.set(volumeId, manifest.totalPages);
    return manifest.totalPages;
  }
  const { doc, totalPages } = await loadVolume(volumeId);
  totalPagesCache.set(volumeId, totalPages);
  await mkdir(volumeDir(volumeId), { recursive: true });
  await writeFile(manifestPath(volumeId), JSON.stringify({ totalPages } satisfies VolumeManifest));
  void doc;
  return totalPages;
}

/**
 * 确保单页 PDF 存在并返回其绝对路径。
 * 未命中缓存时实时提取该页写入缓存，并触发后台整册预热。
 */
export async function ensureTextbookPage(volumeId: string, page: number): Promise<string> {
  const file = TEXTBOOK_FILES[volumeId];
  if (!file) throw new Error("未找到该册电子课本");

  const target = pageFilePath(volumeId, page);
  try {
    await readFile(target);
    return target; // 缓存命中
  } catch {
    // 未命中，继续
  }

  const { doc, totalPages } = await loadVolume(volumeId);
  if (!totalPagesCache.has(volumeId)) totalPagesCache.set(volumeId, totalPages);
  if (page < 1 || page > totalPages) throw new Error(`页码超出范围（1-${totalPages}）`);

  // 实时提取当前页
  await mkdir(volumeDir(volumeId), { recursive: true });
  const single = await PDFDocument.create();
  const [copied] = await single.copyPages(doc, [page - 1]);
  single.addPage(copied);
  const bytes = await single.save({ useObjectStreams: false });
  await writeFile(target, bytes);

  // 首次访问时补写 manifest
  if (!(await readManifest(volumeId))) {
    await writeFile(manifestPath(volumeId), JSON.stringify({ totalPages } satisfies VolumeManifest));
  }

  // 触发后台整册预热（不阻塞当前响应）
  void prewarmVolume(volumeId);
  return target;
}

/** 后台预热：把整册逐页拆分写入缓存（幂等，带进程内锁） */
async function prewarmVolume(volumeId: string): Promise<void> {
  if (prewarming.has(volumeId)) return;
  prewarming.add(volumeId);
  try {
    const { doc, totalPages } = await loadVolume(volumeId);
    totalPagesCache.set(volumeId, totalPages);
    await mkdir(volumeDir(volumeId), { recursive: true });
    await writeFile(manifestPath(volumeId), JSON.stringify({ totalPages } satisfies VolumeManifest));
    for (let page = 1; page <= totalPages; page += 1) {
      const target = pageFilePath(volumeId, page);
      try {
        await readFile(target);
        continue; // 已缓存
      } catch {
        // 未缓存，继续提取
      }
      try {
        const single = await PDFDocument.create();
        const [copied] = await single.copyPages(doc, [page - 1]);
        single.addPage(copied);
        const bytes = await single.save({ useObjectStreams: false });
        await writeFile(target, bytes);
      } catch {
        // 单页失败不阻断预热，下次访问时重试
      }
    }
  } catch {
    // 预热失败静默，下次访问实时提取兜底
  } finally {
    prewarming.delete(volumeId);
  }
}
