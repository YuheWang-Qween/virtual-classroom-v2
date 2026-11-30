// ============================================================
// 电子课本：册别 → PDF 文件 + 每个课时 / 节在 PDF 中的起始页
// 文件放在 content/textbooks/（不公开，经 /api/textbook/[volumeId] 登录后读取）
//
// 页码来源：
//   - 有文字层的 10 册：按课时编号在正文中首次出现的页查找，跳过目录页；高中 20 处与逐页截图核对一致
//   - 九年级下册（扫描版）：逐页截图读出
//   - 常微分方程（扫描版）：目录印刷页码 + 11（第 15、138、218 页 OCR 核对）
// 页码均为 PDF 页序（从 1 开始），用于浏览器 PDF 阅读器的 #page=N
// ============================================================

export interface TextbookFile {
  fileName: string;
  title: string;
  /** 课时 id（中学）或节 id（大学）→ PDF 起始页 */
  pages: Record<string, number>;
}

export const TEXTBOOK_FILES: Record<string, TextbookFile> = {
  j7a: { fileName: "j7a.pdf", title: "人教版数学七年级上册", pages: { "j7a-u1-l1": 9, "j7a-u1-l2": 14, "j7a-u1-l3": 15, "j7a-u1-l4": 18, "j7a-u1-l5": 20, "j7a-u1-l6": 21, "j7a-u2-l1": 32, "j7a-u2-l2": 37, "j7a-u2-l3": 45, "j7a-u2-l4": 50, "j7a-u2-l5": 58, "j7a-u2-l6": 61, "j7a-u2-l7": 62, "j7a-u3-l1": 70, "j7a-u4-l1": 76, "j7a-u4-l2": 86, "j7a-u5-l1": 96, "j7a-u5-l2": 102, "j7a-u6-l1": 118, "j7a-u6-l2": 122, "j7a-u6-l3": 127, "j7a-u6-l4": 140, "j7a-u7-l1": 158, "j7a-u7-l2": 162, "j7a-u7-l3": 169, "j7a-u7-l4": 171, "j7a-u7-l5": 177, "j7a-u7-l6": 180, "j7a-u7-l7": 183, "j7a-u8-l1": 196 } },
  j7b: { fileName: "j7b.pdf", title: "人教版数学七年级下册", pages: { "j7b-u1-l1": 9, "j7b-u1-l2": 10, "j7b-u1-l3": 14, "j7b-u1-l4": 18, "j7b-u1-l5": 20, "j7b-u1-l6": 22, "j7b-u1-l7": 29, "j7b-u1-l8": 33, "j7b-u2-l1": 47, "j7b-u2-l2": 55, "j7b-u2-l3": 59, "j7b-u3-l1": 71, "j7b-u3-l2": 74, "j7b-u3-l3": 79, "j7b-u3-l4": 81, "j7b-u4-l1": 95, "j7b-u4-l2": 98, "j7b-u4-l3": 102, "j7b-u4-l4": 108, "j7b-u5-l1": 128, "j7b-u5-l2": 130, "j7b-u5-l3": 138, "j7b-u5-l4": 145, "j7b-u6-l1": 153, "j7b-u7-l1": 158, "j7b-u7-l2": 160, "j7b-u7-l3": 167, "j7b-u7-l4": 172, "j7b-u7-l5": 178, "j7b-u8-l1": 195 } },
  j8a: { fileName: "j8a.pdf", title: "人教版数学八年级上册", pages: { "j8a-u1-l1": 9, "j8a-u1-l2": 12, "j8a-u1-l3": 14, "j8a-u1-l4": 18, "j8a-u1-l5": 22, "j8a-u2-l1": 30, "j8a-u3-l1": 36, "j8a-u3-l2": 39, "j8a-u3-l3": 55, "j8a-u4-l1": 69, "j8a-u4-l2": 72, "j8a-u4-l3": 79, "j8a-u4-l4": 85, "j8a-u4-l5": 89, "j8a-u5-l1": 101, "j8a-u6-l1": 105, "j8a-u6-l2": 106, "j8a-u6-l3": 110, "j8a-u6-l4": 119, "j8a-u6-l5": 121, "j8a-u7-l1": 131, "j8a-u7-l2": 135, "j8a-u8-l1": 145, "j8a-u8-l2": 147, "j8a-u8-l3": 153, "j8a-u8-l4": 159, "j8a-u8-l5": 165, "j8a-u8-l6": 171 } },
  j8b: { fileName: "j8b.pdf", title: "人教版数学八年级下册", pages: { "j8b-u1-l1": 9, "j8b-u1-l2": 13, "j8b-u1-l3": 20, "j8b-u2-l1": 30, "j8b-u2-l2": 41, "j8b-u3-l1": 53, "j8b-u3-l2": 56, "j8b-u3-l3": 62, "j8b-u3-l4": 66, "j8b-u3-l5": 70, "j8b-u3-l6": 75, "j8b-u3-l7": 79, "j8b-u3-l8": 82, "j8b-u4-l1": 97, "j8b-u4-l2": 107, "j8b-u5-l1": 121, "j8b-u5-l2": 124, "j8b-u5-l3": 134, "j8b-u5-l4": 138, "j8b-u6-l1": 150, "j8b-u7-l1": 156, "j8b-u7-l2": 164, "j8b-u7-l3": 175, "j8b-u7-l4": 183, "j8b-u7-l5": 189, "j8b-u8-l1": 199 } },
  j9a: { fileName: "j9a.pdf", title: "人教版数学九年级上册", pages: { "j9a-u1-l1": 9, "j9a-u1-l2": 12, "j9a-u1-l3": 16, "j9a-u1-l4": 19, "j9a-u1-l5": 22, "j9a-u1-l6": 27, "j9a-u2-l1": 37, "j9a-u2-l2": 40, "j9a-u2-l3": 43, "j9a-u2-l4": 49, "j9a-u2-l5": 53, "j9a-u2-l6": 58, "j9a-u3-l1": 71, "j9a-u3-l2": 74, "j9a-u3-l3": 81, "j9a-u4-l1": 94, "j9a-u5-l1": 99, "j9a-u5-l2": 106, "j9a-u5-l3": 108, "j9a-u5-l4": 110, "j9a-u6-l1": 121, "j9a-u6-l2": 123, "j9a-u6-l3": 130, "j9a-u6-l4": 132, "j9a-u6-l5": 134, "j9a-u6-l6": 141, "j9a-u7-l1": 155, "j9a-u7-l2": 157, "j9a-u7-l3": 165, "j9a-u7-l4": 168, "j9a-u8-l1": 180 } },
  j9b: { fileName: "j9b.pdf", title: "人教版数学九年级下册", pages: { "j9b-u1-l1": 6, "j9b-u1-l2": 9, "j9b-u1-l3": 13, "j9b-u1-l4": 18, "j9b-u1-l5": 23, "j9b-u1-l6": 30, "j9b-u2-l1": 43, "j9b-u2-l2": 54, "j9b-u2-l3": 56, "j9b-u3-l1": 69, "j9b-u4-l1": 75, "j9b-u4-l2": 83, "j9b-u4-l3": 86, "j9b-u5-l1": 97, "j9b-u6-l1": 103, "j9b-u6-l2": 106, "j9b-u6-l3": 113, "j9b-u6-l4": 121 } },
  s1a: { fileName: "s1a.pdf", title: "人教A版数学必修第一册", pages: { "s1a-u1-l1": 7, "s1a-u1-l2": 13, "s1a-u1-l3": 16, "s1a-u1-l4": 23, "s1a-u1-l5": 26, "s1a-u1-l6": 32, "s1a-u1-l7": 34, "s1a-u2-l1": 43, "s1a-u2-l2": 50, "s1a-u2-l3": 56, "s1a-u3-l1": 66, "s1a-u3-l2": 73, "s1a-u3-l3": 82, "s1a-u3-l4": 88, "s1a-u3-l5": 95, "s1a-u3-l6": 99, "s1a-u4-l1": 110, "s1a-u4-l2": 113, "s1a-u4-l3": 117, "s1a-u4-l4": 122, "s1a-u4-l5": 128, "s1a-u4-l6": 130, "s1a-u4-l7": 136, "s1a-u4-l8": 138, "s1a-u4-l9": 142, "s1a-u4-l10": 148, "s1a-u4-l11": 150, "s1a-u4-l12": 154, "s1a-u5-l1": 165, "s1a-u6-l1": 174, "s1a-u6-l2": 178, "s1a-u6-l3": 183, "s1a-u6-l4": 188, "s1a-u6-l5": 194, "s1a-u6-l6": 202, "s1a-u6-l7": 207, "s1a-u6-l8": 215, "s1a-u6-l9": 221, "s1a-u6-l10": 231, "s1a-u6-l11": 237, "s1a-u6-l12": 238, "s1a-u6-l13": 248 } },
  s1b: { fileName: "s1b.pdf", title: "人教A版数学必修第二册", pages: { "s1b-u1-l1": 7, "s1b-u1-l2": 7, "s1b-u1-l3": 8, "s1b-u1-l4": 13, "s1b-u1-l5": 17, "s1b-u1-l6": 19, "s1b-u1-l7": 23, "s1b-u1-l8": 31, "s1b-u1-l9": 33, "s1b-u1-l10": 35, "s1b-u1-l11": 37, "s1b-u1-l12": 40, "s1b-u1-l13": 44, "s1b-u1-l14": 46, "s1b-u1-l15": 48, "s1b-u2-l1": 69, "s1b-u3-l1": 74, "s1b-u3-l2": 76, "s1b-u3-l3": 81, "s1b-u3-l4": 83, "s1b-u3-l5": 89, "s1b-u3-l6": 92, "s1b-u4-l1": 103, "s1b-u4-l2": 113, "s1b-u4-l3": 120, "s1b-u4-l4": 122, "s1b-u4-l5": 130, "s1b-u4-l6": 134, "s1b-u4-l7": 139, "s1b-u4-l8": 141, "s1b-u4-l9": 145, "s1b-u4-l10": 152, "s1b-u4-l11": 155, "s1b-u4-l12": 161, "s1b-u5-l1": 180, "s1b-u5-l2": 187, "s1b-u5-l3": 192, "s1b-u5-l4": 199, "s1b-u5-l5": 208, "s1b-u5-l6": 211, "s1b-u5-l7": 217, "s1b-u5-l8": 226, "s1b-u6-l1": 234, "s1b-u6-l2": 237, "s1b-u6-l3": 241, "s1b-u6-l4": 247, "s1b-u6-l5": 255, "s1b-u6-l6": 260, "s1b-u6-l7": 264 } },
  s2a: { fileName: "s2a.pdf", title: "人教A版数学选择性必修第一册", pages: { "s2a-u1-l1": 6, "s2a-u1-l2": 10, "s2a-u1-l3": 16, "s2a-u1-l4": 21, "s2a-u1-l5": 24, "s2a-u1-l6": 31, "s2a-u1-l7": 38, "s2a-u2-l1": 56, "s2a-u2-l2": 60, "s2a-u2-l3": 64, "s2a-u2-l4": 67, "s2a-u2-l5": 69, "s2a-u2-l6": 75, "s2a-u2-l7": 77, "s2a-u2-l8": 79, "s2a-u2-l9": 83, "s2a-u2-l10": 87, "s2a-u2-l11": 90, "s2a-u2-l12": 96, "s2a-u2-l13": 101, "s2a-u3-l1": 110, "s2a-u3-l2": 114, "s2a-u3-l3": 123, "s2a-u3-l4": 126, "s2a-u3-l5": 135, "s2a-u3-l6": 139 } },
  s2b: { fileName: "s2b.pdf", title: "人教A版数学选择性必修第二册", pages: { "s2b-u1-l2": 17, "s2b-u1-l3": 23, "s2b-u1-l4": 32, "s2b-u1-l5": 39, "s2b-u1-l6": 49, "s2b-u2-l1": 64, "s2b-u2-l2": 69, "s2b-u2-l3": 77, "s2b-u2-l4": 81, "s2b-u2-l5": 83, "s2b-u2-l6": 89, "s2b-u2-l7": 94, "s2b-u1-l1": 6 } },
  s2c: { fileName: "s2c.pdf", title: "人教A版数学选择性必修第三册", pages: { "s2c-u1-l1": 6, "s2c-u1-l2": 19, "s2c-u1-l3": 22, "s2c-u1-l4": 26, "s2c-u1-l5": 28, "s2c-u1-l6": 34, "s2c-u1-l7": 36, "s2c-u2-l1": 44, "s2c-u3-l1": 49, "s2c-u3-l2": 54, "s2c-u3-l3": 61, "s2c-u3-l4": 67, "s2c-u3-l5": 72, "s2c-u3-l6": 77, "s2c-u3-l7": 82, "s2c-u3-l8": 88, "s2c-u4-l1": 98, "s2c-u4-l2": 101, "s2c-u4-l3": 110, "s2c-u4-l4": 112, "s2c-u4-l5": 129, "s2c-u4-l6": 133, "s2c-u5-l1": 146 } },
  ode4: { fileName: "ode4.pdf", title: "常微分方程（第四版）", pages: { "ode4-c1-s1": 12, "ode4-c1-s2": 18, "ode4-c2-s1": 26, "ode4-c2-s2": 37, "ode4-c2-s3": 42, "ode4-c2-s4": 53, "ode4-c3-s1": 63, "ode4-c3-s2": 72, "ode4-c3-s3": 75, "ode4-c3-s4": 80, "ode4-c4-s1": 85, "ode4-c4-s2": 94, "ode4-c4-s3": 108, "ode4-c5-s1": 121, "ode4-c5-s2": 136, "ode4-c5-s3": 149, "ode4-c6-s1": 158, "ode4-c6-s2": 169, "ode4-c6-s3": 184, "ode4-c7-s1": 194, "ode4-c7-s2": 201, "ode4-c7-s3": 206, "ode4-c7-s4": 211, "ode4-c8-s1": 220, "ode4-c8-s2": 226, "ode4-c8-s3": 229 } },
};

/** 电子课本阅读地址：打开内置阅读器并定位到该课时 / 节的起始页 */
export function getTextbookLink(volumeId: string, itemId?: string): { url: string; page?: number } | null {
  const file = TEXTBOOK_FILES[volumeId];
  if (!file) return null;
  const page = itemId ? file.pages[itemId] : undefined;
  return { url: `/textbook/${volumeId}${page ? `?page=${page}` : ""}`, page };
}
