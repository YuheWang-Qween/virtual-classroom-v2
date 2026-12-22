import { NextRequest } from "next/server";
import { requireSession } from "@/lib/require-session";
import { createLLMClient, getVisionLLMModel, invokeText, LATEX_RULES } from "@/lib/math/llm";

export const runtime = "nodejs";

// ============================================================
// 图片题识别（功能清单第 16 项）
// 上传含公式、图形的题目图片 → 识别题面文字，公式转 LaTeX，图形用文字描述
// ⚠️ 识别效果需单独验收，不能以语音板书能显示文字代替
// ============================================================

const MAX_DATA_URL_LENGTH = 6 * 1024 * 1024;

const SYSTEM_PROMPT = `你是数学题目录入员。请把图片中的数学题完整、准确地转写成文字。
- 保留题号、小问编号和全部已知条件，不要解题、不要补充答案
- 公式用 \\( ... \\) 包裹的 LaTeX 行内公式
- 图中若有几何图形、函数图像或表格，用【图】开头的一段文字描述关键信息（点、线、角的标注与位置关系、坐标、数据），让没看到图的学生也能作答
- 看不清的地方标注【看不清】，不要猜
${LATEX_RULES}
只输出转写后的题面。`;

export async function POST(req: NextRequest) {
  const unauthorized = await requireSession(req);
  if (unauthorized) return unauthorized;

  const body = (await req.json()) as { image?: string };
  const image = typeof body.image === "string" ? body.image : "";
  if (!/^data:image\/(png|jpe?g|webp|gif);base64,/.test(image)) {
    return Response.json({ error: "请上传 PNG / JPG / WebP 图片" }, { status: 400 });
  }
  if (image.length > MAX_DATA_URL_LENGTH) {
    return Response.json({ error: "图片过大，请压缩后再上传" }, { status: 413 });
  }

  try {
    const { client } = createLLMClient(req);
    const text = await invokeText(
      client,
      [
        { role: "system", content: SYSTEM_PROMPT },
        {
          role: "user",
          content: [
            { type: "image_url", image_url: { url: image, detail: "high" } },
            { type: "text", text: "请转写这道题" },
          ],
        },
      ],
      0.1,
      getVisionLLMModel(),
    );
    const cleaned = text.replace(/^```[a-z]*\n?|```$/g, "").trim();
    if (!cleaned) return Response.json({ error: "没有识别出题面" }, { status: 502 });
    return Response.json({ text: cleaned.slice(0, 3000) });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    console.error("[RecognizeQuestion] 错误:", message);
    return Response.json({ error: `识别失败：${message}` }, { status: 500 });
  }
}
