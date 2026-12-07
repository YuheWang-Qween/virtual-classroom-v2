import transcriptions from "../../content/question-bank/reviewed/text.json";
import scanLayout from "./scan-layout.json";
import { readTextbookExercises } from "@/lib/math/textbook-exercises";
import { TEXTBOOK_FILES } from "@/lib/math/textbook-pages";
import type { TextbookExercise } from "@/lib/math/types";

const shortRow = /^(?:[A-Za-z0-9+−=./°-]{1,5}|[△∠√→])$/u;

function reviewReason(question: TextbookExercise, scanned: boolean): string | undefined {
  if (Object.hasOwn(transcriptions, question.id)) return;
  if (scanned) return "扫描识别";
  if (question.hasFigure || /如图|下图|图中|下表|表格/u.test(question.text)) return "图表条件";
  let consecutive = 0;
  for (const line of question.text.split("\n")) {
    consecutive = shortRow.test(line.trim()) ? consecutive + 1 : 0;
    if (consecutive >= 3) return "连续短行";
  }
  if (/\d+\.\d+\.\d+\.\d+/u.test(question.text)) return "数字粘连";
}

function compactIds(numbers: number[]): string {
  const ranges: [number, number][] = [];
  for (const number of numbers) {
    const last = ranges.at(-1);
    if (last && last[1] + 1 === number) last[1] = number;
    else ranges.push([number, number]);
  }
  return ranges.map(([start, end]) => {
    const first = String(start).padStart(4, "0");
    return start === end ? first : `${first}–${String(end).padStart(4, "0")}`;
  }).join("、");
}

async function main(): Promise<void> {
  const table = ["| 教材 | 题数 | 已有人工校订 | 建议对照原书 |", "| --- | ---: | ---: | ---: |"];
  const details: string[] = [];
  for (const [volumeId, book] of Object.entries(TEXTBOOK_FILES)) {
    const questions = await readTextbookExercises(volumeId);
    if (!questions?.length) throw new Error(`题库缺失 ${volumeId}`);
    const groups = new Map<string, number[]>();
    const scanned = Object.hasOwn(scanLayout, volumeId);
    for (const question of questions) {
      const reason = reviewReason(question, scanned);
      if (!reason) continue;
      const numbers = groups.get(reason) ?? [];
      numbers.push(Number(question.id.split("-")[1]));
      groups.set(reason, numbers);
    }
    const reviewed = questions.filter((question) => Object.hasOwn(transcriptions, question.id)).length;
    const pending = [...groups.values()].reduce((total, numbers) => total + numbers.length, 0);
    table.push(`| ${book.title} | ${questions.length} | ${reviewed} | ${pending} |`);
    if (pending) details.push(`### ${book.title}（${volumeId}）`, "", ...[...groups].map(([reason, numbers]) => `- ${reason}（${numbers.length} 题）　${compactIds(numbers)}`), "");
  }
  process.stdout.write([
    "# 教材习题格式复核", "",
    "表中列出课堂实际使用的题面。扫描册按尚待人工核对的题号汇总。其他册列出涉及图表、连续短行或多列数字可能粘连的题目，供核对图中条件、表格列和公式次序。", "",
    ...table, "", "## 按题号核对", "",
    "每节列出册别和题号后四位。连续编号用范围表示，例如 `j8b` 册的 `0064–0065` 表示 `j8b-0064` 和 `j8b-0065`。范围两端均包括在内。", "",
    ...details,
  ].join("\n"));
}

void main();
