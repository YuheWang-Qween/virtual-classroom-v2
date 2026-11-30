// 导出课时目录与电子课本页码，供 extract.py 使用：pnpm tsx scripts/question-bank/dump-catalog.ts > /tmp/qb-catalog.json
import { MATH_CATALOG } from '../../src/lib/math/curriculum';
import { TEXTBOOK_FILES } from '../../src/lib/math/textbook-pages';

const out = MATH_CATALOG.map((v) => ({
  id: v.id,
  lessons: v.units.flatMap((u) => u.lessons.map((l) => ({ id: l.id, title: l.title, unit: u.title, page: TEXTBOOK_FILES[v.id]?.pages[l.id] ?? null }))),
}));
process.stdout.write(JSON.stringify(out));
