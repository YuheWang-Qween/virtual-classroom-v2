# 虚拟课堂 · AI 教学模拟平台

面向实习教师的 AI 课堂模拟应用：用户扮演实习老师，与 12 名 AI 模拟的初中生进行**语音互动授课**，系统基于课堂表现生成教学评估报告。

> 唐山师范学院 · AI 教学模拟平台

## 功能特性

- **三阶段流程**：选择学科与教材 → 语音互动授课 → 下课生成课堂报告
- **12 名 AI 学生**：6 男 6 女，各有独立性格、学习能力、语言风格与专属 TTS 音色，按 4×3 座次表分布
- **多角色课堂对话**：每轮 2~4 名学生自发回复（LLM 驱动），支持点名提问、发言频率均衡控制
- **语音闭环**：Web Audio VAD 自动断句 → ASR 识别 → LLM 生成学生回复 → 按学生音色 TTS 播报
- **试讲课件**：中学、大学课堂右栏均可上传自己的 PowerPoint、Word 或 PDF，逐页展示、跳页或放大。课件仅在浏览器本地读取，不再把讲授语音显示成板书。
- 中学和大学数学课堂的讲课、答题视频均以原画质静音播放。每次点击「发给学生」都会从头播放对应学段的答题片段，播完自动回到讲课画面。
- **AI 助教**：左栏文本问答，可读取教材、全部课堂对话与学生画像，提供教学建议
- **下课报告**：HTML 格式完整报告，含参与度分析、教学评价与改进建议
- **3 套主题**：晨光校园 / 书香雅苑 / 薄暮校园，各绑定专属实景背景与配色

## 技术栈

- **框架**: Next.js 16 (App Router) + React 19 + TypeScript 5
- **UI**: shadcn/ui (Radix UI) + Tailwind CSS 4
- **AI**: `coze-coding-dev-sdk`（LLM 多角色对话 / TTS 音色合成 / ASR 语音识别）
- **包管理**: pnpm

## 快速开始

```bash
# 安装依赖（必须使用 pnpm）
pnpm install

# 开发模式（沙箱环境用 coze dev；本地等价 pnpm dev）
pnpm dev

# 类型检查 / Lint / 构建
pnpm ts-check
pnpm lint
pnpm build
```

> AI 能力依赖 `coze-coding-dev-sdk` 的运行时凭据环境。在扣子编程沙箱中开箱即用；本地运行需自行配置对应环境变量。

## 开课补充材料

在开课向导第三步点「添加补充材料（可选）」，可以直接输入讲稿，也可以多选 PDF、Word（.doc、.docx）、PowerPoint（.ppt、.pptx）、TXT 或 Markdown（.md）文件。浏览器按选择顺序将正文追加到同一个可编辑的文本框。单文件上限 10 MB，每课共 16,000 字，达到上限会提示。扫描件和图片课件可先做 OCR，再导入识别文字。

两种课堂均可跳过补充材料。填写后，课时备课、备选题、虚拟学生、带教导师和下课报告使用教师核对后的正文作为参考。

## 课堂展示课件

进入课堂，打开「课件 / 发题」并选择「上传试讲课件」。可随时更换文件，放大后可用左右方向键翻页、Esc 返回。单文件上限 30 MB、200 页。退出课堂后释放课件，不保存到学情记录，也不作为 AI 补充材料。

- PowerPoint（.ppt、.pptx）：按顺序展示非隐藏幻灯片，包括文字、内嵌图片和原生数学公式。静态预览不播放动画或音视频，不加载外链图片。
- Word（.doc、.docx）：在本机生成分页预览，保留正文、表格、内嵌图片和公式。字体替换和复杂对象可能与 Word 不同；台上需要固定版式时，可从 Word 导出 PDF。
- PDF（.pdf）：直接渲染原页，无需 OCR，纯图片的扫描件也可展示。受密码保护的文档请先解除密码。

课件兼容性回归已接入 `pnpm run validate`，也可单独运行 `pnpm run test:courseware`。测试逐页核对公式、中文断行、组合叠放、图片裁剪和表格位置，包含独立生成的 PPTX 及由 LibreOffice 导出的旧版 PPT。

安装依赖时会准备本地 PDF 渲染资源并生成课件 worker；修改 worker 后运行 `pnpm run build:slide-viewer`。Word 预览使用随应用提供的 [Droid Sans Fallback](https://android.googlesource.com/platform/frameworks/base/+/refs/tags/android-14.0.0_r1/data/fonts/) 显示中文，授权见 `public/classroom-fonts/NOTICE`。

## 教材习题

「发题区 → 教材习题」覆盖内置的 11 册中学数学教材和大学《常微分方程（第四版）》。中学试讲或大学从教材目录开课时，可以按本课或本章选题。习题以文字和数学公式展示，选中后可展开全文。点击题目下方的「查看原图」可在新标签页核对这道题的教材裁图。虚拟学生作答和按需生成的 AI 参考答案使用同一份题文。参考答案仅供讲授者查看。

维护题库（需 PyMuPDF 和 Pillow）：

```bash
pnpm exec tsx scripts/question-bank/dump-catalog.ts > /tmp/qb-catalog.json
python3 scripts/question-bank/extract.py /tmp/qb-catalog.json --out /tmp/qb-review j7b j8a j8b j9a s1b s2a s2b s2c
xcrun swiftc -O scripts/question-bank/ocr.swift -o /tmp/textbook-ocr
/tmp/textbook-ocr content/textbooks/j9b.pdf 5 132 > /tmp/j9b-ocr.json
/tmp/textbook-ocr content/textbooks/ode4.pdf 12 236 > /tmp/ode4-ocr.json
python3 scripts/question-bank/scan.py /tmp/qb-catalog.json j9b /tmp/j9b-ocr.json --out /tmp/qb-review
python3 scripts/question-bank/scan.py /tmp/qb-catalog.json ode4 /tmp/ode4-ocr.json --out /tmp/qb-review
```

扫描册的题组范围、题号补正及补充图形位置见 `scripts/question-bank/scan-layout.json`，坐标为从 PDF 页左上角起算的千分比。提取器按册保存题文初稿和核对用裁图，去掉 `--out` 会重写所选册别的提取结果。核对后的题文按题号存放在 `content/question-bank/reviewed/text.json`，可用 LaTeX 录入公式、用文字补足图表条件。课堂优先读取这些校订，文字缺失时会提示暂不能发题。

有文字层的教材按分数线和字符的位置还原分数、上下标和数据列。运行 `pnpm exec tsx --test scripts/question-bank/textbook-exercises.test.ts` 可逐题检查公式渲染、缺字、题号和课时，并验证发题和参考答案读取相同的题文。

按册查看需要对照原书的题号，见[教材习题格式复核](docs/教材习题格式复核.md)。更新题面后可运行 `pnpm exec tsx scripts/question-bank/audit-text.ts` 重新生成清单。

## 超星登录配置

应用使用超星 OAuth 验证身份，并通过 Supabase Auth 保存登录态。学生可直接进入超星登录；教师需先输入服务端校验的教师口令，再进入超星登录。登录身份保存在可信的 `app_metadata.app_role` 中。

本地开发前复制 `.env.example` 为 `.env` 并填写其中的 `CHAOXING_*`、`TEACHER_LOGIN_CODE` 和 `COZE_SUPABASE_*` 配置。教师口令未配置时按当前产品要求默认为 `123`。生产环境的 `CHAOXING_REDIRECT_URI` 必须与超星后台登记的 HTTPS 回调地址完全一致。

## 目录结构

```
src/
├── app/
│   ├── api/
│   │   ├── chat/route.ts        # 多学生对话（SSE 流式，JSON 多角色输出）
│   │   ├── tts/route.ts         # TTS 合成（按学生音色，含限流重试）
│   │   ├── asr/route.ts         # 语音识别
│   │   ├── assistant/route.ts   # AI 助教（SSE 流式）
│   │   └── end-class/route.ts   # 下课报告生成（SSE 流式）
│   ├── globals.css              # 全局样式与主题变量
│   ├── layout.tsx               # 根布局
│   └── page.tsx                 # 主页面（选择/上课/报告 三阶段状态机）
├── components/
│   ├── classroom-view.tsx       # 教室视图（视频背景 + 学生标记 + 气泡 + VAD 语音）
│   ├── teacher-panel.tsx        # 左栏（AI 助教 + 座次表 + 下课按钮）
│   └── ui/                      # shadcn/ui 组件库
└── lib/
    ├── students.ts              # 12 名学生人设（性格/音色/头像/气泡色）
    ├── subjects.ts              # 8 学科配置（含教学风格提示词）
    ├── theme.tsx                # 3 套主题定义
    └── types.ts                 # 共享类型

public/
├── avatars/                     # 12 名学生 3D 形象头像
├── subjects/                    # 8 学科圆形图标
├── classroom-middle-lesson.mp4 / classroom-college.mp4   # 中学、大学讲课画面
├── classroom-middle-exercise.mp4 / classroom-college-exercise.mp4   # 中学、大学发题画面（原片）
├── bg-morning.jpg / bg-scholar.jpg / campus-bg.jpg   # 主题背景
└── school-badge.png             # 校徽
```

## 文档

- `AGENTS.md` — 工程规范、模块职责与关键注意事项
- `DESIGN.md` — 设计规范（主题体系、Design Tokens、布局与交互约定）

## 许可

仅供教学模拟演示使用。
