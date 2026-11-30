// 导出课时目录与电子课本页码，供 extract.py 使用：pnpm tsx scripts/question-bank/dump-catalog.ts > /tmp/qb-catalog.json
import { MATH_CATALOG } from '../../src/lib/math/curriculum';
import { COLLEGE_TEXTBOOKS } from '../../src/lib/math/college-catalog';
import { TEXTBOOK_FILES } from '../../src/lib/math/textbook-pages';

const out = [
  ...MATH_CATALOG.map((volume) => ({
    id: volume.id,
    lessons: volume.units.flatMap((unit) => unit.lessons.map((lesson) => ({
      id: lesson.id, title: lesson.title, unit: unit.title, page: TEXTBOOK_FILES[volume.id]?.pages[lesson.id] ?? null,
    }))),
  })),
  ...COLLEGE_TEXTBOOKS.map((book) => ({
    id: book.id,
    lessons: book.chapters.flatMap((chapter) => chapter.sections.map((section) => ({
      id: section.id, title: `${section.no} ${section.title}`, unit: chapter.title, page: TEXTBOOK_FILES[book.id]?.pages[section.id] ?? null,
    }))),
  })),
];
process.stdout.write(JSON.stringify(out));
