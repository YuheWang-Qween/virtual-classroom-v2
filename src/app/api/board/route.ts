import { NextRequest } from "next/server";
import { requireSession } from "@/lib/require-session";
import {
  createLLMClient,
  invokeText,
  extractJson,
  asRecord,
  asString,
  LATEX_RULES,
} from "@/lib/math/llm";
import { sanitizeLatex } from "@/lib/math/latex";
import type { BoardBlock } from "@/lib/math/types";

export const runtime = "nodejs";

// ============================================================
// 语音同步板书（功能清单第 7、8 项）
// 把讲授者「已经说出的一句话」整理成板书：普通文字 + 公式 + 多步推导
// ⚠️ 只整理已说内容，绝不补充讲授者没说的下一步（板书不是提词稿）
// ⚠️ 口述公式识别准确率待单独验收
// ============================================================

const SYSTEM_PROMPT = `你是数学课的板书员，把老师刚刚口述的一段话整理成黑板板书。

## 规则（极其重要）
1. **只写老师已经说出的内容**，不补充、不推测、不替老师写出下一步或结论。老师没说完的推导就停在他说到的那一步。
2. 把口述数学表达转成规范公式，例如「x 的平方加 2x 加 1 等于零」→ x^{2}+2x+1=0；「根号 2 分之 1」→ \\frac{1}{\\sqrt{2}}；「当 x 趋于 0 时 sin x 比 x 的极限」→ \\lim_{x\\to 0}\\frac{\\sin x}{x}。
3. 语音识别可能把数学词听错（如「义元」→「一元」、「根号」→「跟号」），结合数学语境纠正，但不改变老师的意思。
4. 连续推导要**每一步单独一个 math 块**，按老师说的先后顺序排列，让人看得出上一步是什么、推到了哪里。推导步可以用 = 开头表示接上一步。
5. 只有**纯粹的课堂组织管理话**（如「大家坐好」「翻到第 3 页」「谁来回答」「下课」）才输出空数组；只要这段话包含任何数学知识、概念、定义、例题、推导、结论或讲解说明，就**必须**输出对应的文字块/公式块。
6. 文字块要精炼，像板书要点，不要逐字记录。

${LATEX_RULES}

## 输出格式
只输出 JSON：{"blocks":[{"type":"text","text":"..."},{"type":"math","latex":"..."}]}`;

function parseBlocks(raw: string): BoardBlock[] | null {
  const data = asRecord(extractJson(raw));
  if (!Array.isArray(data.blocks)) return null;
  const blocks: BoardBlock[] = [];
  for (const item of data.blocks) {
    const rec = asRecord(item);
    if (rec.type === "math") {
      const latex = sanitizeLatex(asString(rec.latex, 600).replace(/^\$+|\$+$/g, ""));
      if (latex) blocks.push({ type: "math", latex });
    } else if (rec.type === "text") {
      const text = asString(rec.text, 400);
      if (text) blocks.push({ type: "text", text });
    }
  }
  return blocks.slice(0, 16);
}

export async function POST(req: NextRequest) {
  const unauthorized = await requireSession(req);
  if (unauthorized) return unauthorized;

  const body = (await req.json()) as { utterance?: string; recent?: string[]; topic?: string };
  const utterance = asString(body.utterance, 1500);
  if (!utterance) return Response.json({ error: "缺少讲授内容" }, { status: 400 });
  const recent = Array.isArray(body.recent)
    ? body.recent.map((r) => asString(r, 400)).filter(Boolean).slice(-4)
    : [];

  try {
    const { client } = createLLMClient(req);
    const raw = await invokeText(
      client,
      [
        { role: "system", content: SYSTEM_PROMPT },
        {
          role: "user",
          content: `本课主题：${asString(body.topic, 200) || "数学"}
前面已有的板书（仅供衔接推导格式参考；老师换一种说法重新强调、继续展开都算新内容，必须正常输出）：
${recent.length ? recent.join("\n") : "（无）"}

老师刚刚说的话：
${utterance}`,
        },
      ],
      0.1,
    );
    const blocks = parseBlocks(raw);
    if (!blocks) {
      // 解析失败时退回原话，保证「讲到哪显示到哪」
      return Response.json({ blocks: [{ type: "text", text: utterance }], fallback: true });
    }
    // 保险丝：较长的讲授内容不允许被判成空数组（空数组仅留给「大家坐好」这类短管理话），
    // 防止 LLM 误判「重复/无要点」导致板书漏条目
    if (blocks.length === 0 && utterance.length >= 30) {
      return Response.json({ blocks: [{ type: "text", text: utterance }], fallback: true });
    }
    return Response.json({ blocks });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    console.error("[Board] 错误:", message);
    return Response.json({ blocks: [{ type: "text", text: utterance }], fallback: true });
  }
}
