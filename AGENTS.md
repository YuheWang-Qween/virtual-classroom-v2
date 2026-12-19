# 虚拟课堂 - AI教学模拟应用

## 项目概览

"虚拟课堂"已改造为**数学虚拟课堂智能体**，讲授者（师范生 / 数学专业学生）面向 12 名 AI 虚拟学生（6男6女）语音授课。**小学数学**可自拟课题试讲，**中学数学**按初中或高中人教版教材选课时试讲，**大学数学**从教材选择或自拟知识点讲解。原始需求见《数学虚拟课堂智能体_新增功能清单》（23 项）。

### 版本技术栈

- **Framework**: Next.js 16 (App Router)
- **Core**: React 19
- **Language**: TypeScript 5
- **UI 组件**: shadcn/ui (基于 Radix UI)
- **Styling**: Tailwind CSS 4
- **AI**: coze-coding-dev-sdk (LLM/TTS/ASR)
- **Theme**: vintage-grey 配色 + classic 字体 + lg 圆角 + vintage 阴影

## 目录结构

```
├── public/
│   └── classroom-bg.jpg          # 教室背景图
├── src/
│   ├── app/
│   │   ├── api/
│   │   │   ├── chat/route.ts     # 多学生对话API (SSE流式)
│   │   │   ├── tts/route.ts      # TTS语音合成 (按学生音色)
│   │   │   ├── asr/route.ts      # ASR语音识别
│   │   │   ├── assistant/route.ts # AI助教API (SSE流式)
│   │   │   ├── end-class/route.ts # 下课报告生成API (SSE流式, 学生身份自动落库)
│   │   │   └── practice/         # 学情查询API (my/overview/sessions/[id])
│   │   ├── practice/page.tsx     # 学生端学情分析页 (/practice)
│   │   ├── teacher/page.tsx      # 教师端班级学情页 (/teacher)
│   │   ├── globals.css           # 全局样式 (含主题变量)
│   │   ├── layout.tsx            # 根布局
│   │   └── page.tsx              # 主页面 (登录判定+三阶段状态管理)
│   ├── components/
│   │   ├── classroom-view.tsx    # 教室视图 (背景图+学生位置+气泡+语音控制)
│   │   ├── teacher-panel.tsx     # 左栏面板 (AI助教+座次表+下课按钮)
│   │   ├── session-badge.tsx     # 首页左上角会话徽章 (头像/姓名/角色 + 仅登出)
│   │   ├── practice/             # 学情模块 (practice-ui/report-dialog/双端仪表盘)
│   │   └── ui/                   # Shadcn UI 组件库
│   ├── lib/
│   │   ├── students.ts           # 12个学生完整人设数据模型
│   │   ├── practice-analysis.ts  # LLM结构化学情分析 + 练习记录落库
│   │   ├── practice-query.ts     # 练习记录查询/聚合/按学生分组 (service_role)
│   │   ├── practice-types.ts     # 学情模块类型定义
│   │   └── subjects.ts           # 数学学科类型，开课入口配置见 lib/math/scenes.ts
│   └── storage/database/shared/schema.ts  # Drizzle表定义 (practice_sessions)
```

## 核心功能

### 三阶段流程
1. **选择界面** (`phase: "select"`): 选择学科 + 输入教材内容 → 开始上课
2. **课堂界面** (`phase: "classroom"`): 纯语音互动授课
3. **报告界面** (`phase: "report"`): 下课后的HTML格式课堂报告

### 12名虚拟学生人设 (students.ts)
- 6男6女，每人独立的名字、性格、学习能力、语言特点、音色、气泡颜色、3D头像
- 女生音色（实测可用）：小荷/可爱女生/Vivi/雪艾有声书/调皮公主/知性灿灿 (6种)
- 男生音色（实测可用）：天才同桌/小天/爽朗少年/儒雅/大毅/云舟 (6种)
- ⚠️ 音色ID必须来自 /skills/public/prod/audio/typescript/README.md 官方清单，自定义ID会报 "resource ID is mismatched with speaker related resource"
- TTS 有限流自动重试（1.2s/2.4s递增退避，最多2次）
- 座次表：4行×3列，讲台在下方

### 多角色对话逻辑 (chat/route.ts)
- LLM返回JSON格式：`{"student":"名字","content":"回复内容"}`
- 每轮可2-4个学生回复，非一问一答
- 支持老师指定某学生回复（"XXX你来回答"）
- 学生发言频率均衡控制
- 每个学生回复30-60字，符合其性格和语言特点

### AI助教 (assistant/route.ts)
- 左栏文本输入，SSE流式回复
- 可读取：教材内容 + 全部历史对话 + 全部学生人设
- 用途：教学建议、教材解读、学生分析、课堂管理策略

### 下课报告 (end-class/route.ts)
- 生成完整HTML格式报告
- 包含：基本信息、课堂概括、参与度分析、教学评价、下次课建议
- **图表可视化**：`src/lib/report-charts.ts` 从真实课堂数据确定性计算并生成完整可视化区块——KPI 指标卡（学生发言/参与学生/时长/消息总数）、五维雷达图+进度条明细（参与广度/互动频次/发言均衡/师生互动/时长饱和，含综合得分）、全班发言排行（含 0 次沉默学生）、师生互动环形图、活跃度折线图；提示词要求 LLM 在"参与度分析"末尾输出 `<!--CHART:VISUAL-->` 占位符，生成后注入（无占位符则插到 `</body>` 前，任一图表缺失也兜底插入）；iframe 渲染与下载报告均带图
- 统计：总发言数、参与学生数、上课时长
- **学生身份**下课会自动落库：先流式推送报告（`type:done`），再异步生成结构化学情分析并写 practice_sessions 表，最后推送 `type:saved` 事件通知前端保存结果；教师演示课不入库

## 数学课堂模块（src/lib/math/ + src/components/math/）

| 功能清单编号 | 实现位置 |
|---|---|
| 1 试讲场景 | `lib/math/scenes.ts`（学生身份、互动规则按场景分开） |
| 2/4 教材课时与课标 | `lib/math/curriculum.ts`（初中六册按人教版 2024 新版教材实物拆解，见 `docs/初中数学课时目录.md`；高中五册按人教 A 版 2019 教材实物拆解，见 `docs/高中数学课时目录.md`；初中课标为 2022年版2025年修订，高中课标为 2017年版2025年修订） |
| 4 课标原文接入 | `lib/math/standards/`：初中第四学段课标原文（核心素养、目标、四领域内容要求/学业要求/教学提示、学业质量、教学建议、评价建议、附录2 行为动词分类）与高中必修/选择性必修课标原文（学科核心素养、目标要求、九个主题、学业质量、教学与评价建议、附录1 素养水平划分；必修按水平一、选择性必修按水平二设定目标），按章名匹配领域/主题后注入课时蓝图、带教导师、下课复盘提示词；可读版见 `docs/初中数学课标_2022年版2025年修订_第四学段.md`、`docs/高中数学课标_2017年版2025年修订_必修与选择性必修.md` |
| 3 大学两种入口 | `components/math/lesson-setup.tsx` 与 `lib/math/college-catalog.ts` 支持从《常微分方程》第四版的 8 章 26 节中选择教材小节、建议知识点或整节，也可自拟知识点。选中小节或建议知识点后，学生可自行细分并选一项试讲。目录见 `docs/大学数学教材目录.md` |
| 5/17 育人目标、选题用意必填 | `lib/math/text-check.ts`（只拦无意义占位，判断标准待细化） |
| 6 三栏界面 | `virtual-classroom.tsx`：左 `teacher-panel.tsx`、中 `classroom-view.tsx`、右 `presentation-panel.tsx` + `exercise-panel.tsx` |
| 7/8 试讲课件 | 原语音板书区域改为展示本人的 PPT/PPTX、Word（DOC/DOCX）或 PDF。PowerPoint 在本地 worker 放映，Word 在本地分页为 PDF，PDF 原页按需渲染；不上传课件。语音仍用于对话与复盘，课堂不再调用 `api/board`。 |
| 9 独讲提醒 | `lib/math/mentor-config.ts`（默认 90 秒，试用后调整）+ chat 返回的 mentor 提示；只提示不打断 |
| 10/11 举手与点击点名 | `api/chat` 返回 `hand_raise`；座次表点举手学生→说出疑问，点未举手学生→`trigger: call_on` |
| 12/13/19/20/21 理解检查与追问 | `api/chat` 三种触发：`lecture`（默认安静，讲完片段才举手）/`call_on`/`exercise`；场景规则见 `getSceneInteractionRules` |
| 14/15/16 发题 | `api/lesson-plan` 生成要点与备选题（AI 生成，需质量验收）；自备题粘贴；`api/recognize-question` 图片题识别（待单独验收） |
| 18/22/23 复盘 | `api/end-class` 报告增加知识点覆盖与遗漏、育人目标落实、选题匹配观察（大学场景为追问应对情况） |

- 电子课本：12 册教材 PDF 放在 `content/textbooks/`（不在 `public/`，不能直接下载），经 `GET /api/textbook/[volumeId]` 登录后读取，支持 Range；`lib/math/textbook-pages.ts` 记录每个课时 / 节的起始页。开课页「查看教材」按钮跳内置阅读器 `/textbook/[volumeId]?page=N`（`components/math/textbook-reader.tsx`）：按页加载 `GET /api/textbook/[volumeId]/page/[page]`（`lib/textbook-split.ts` 用 pdf-lib 懒拆分单页 + 磁盘缓存 + 后台整册预热，缓存 dev 在 `content/textbooks/pages/`（不进 git）、prod 在 `/tmp/textbook-pages/`），单页几百 KB 翻页秒开，预加载当前页 ±1，键盘 ←/→ 翻页。教材由项目方提供并声明拥有使用授权
- 课堂按 `SCENES[scene].classroomVideo` 播放讲课画面，发题后播放该场景的 `exerciseVideo`，片段结束后恢复讲课画面。小学数学使用原片 `public/classroom-primary.mp4` 和 `public/classroom-primary-exercise.mp4`。中学和大学的讲课片段分别为 `public/classroom-middle-lesson.mp4` 与 `public/classroom-college.mp4`。
- 学生不再对每句话抢答：讲授中默认不插话，有疑问举手等待点名
- 本地无 Coze 凭证时所有 AI 接口不可用，只能验证界面；AI 行为需部署到 Coze 后实测

## 学情数据模块 (practice)

### 数据库表 practice_sessions（Supabase PostgreSQL）
- Drizzle 定义：`src/storage/database/shared/schema.ts`；建表用 `coze-coding-ai db upgrade`
- 字段：id(uuid)、user_id(=Supabase auth.users.id，无外键)、display_name、student_number(超星学工号)、org_name、subject_id/subject_name、textbook_excerpt(300字)、started_at/ended_at、duration_seconds、message_count、student_message_count、participating_students、report_html、analysis(jsonb)、created_at
- RLS 已启用 + SELECT 策略仅允许本人读取（写入全部走服务端 service_role client，经会话鉴权）
- ⚠️ exec_sql 工具直接执行含 `auth.uid()` 的 CREATE POLICY 会被静默拦截，已用 `current_setting('request.jwt.claims', true)::jsonb ->> 'sub'` 等价写法落库

### 结构化学情分析 (practice-analysis.ts)
- LLM 非流式 `invoke()` 生成严格 JSON：summary/strengths/weaknesses/suggestions/participationScore/teachingScore
- parsePracticeAnalysis 容错解析（去markdown围栏、截取花括号、字段校验、分数clamp 0-100），失败返回 null 不阻断保存

### 查询与聚合 (practice-query.ts)
- 全部走 `getSupabaseAdminClient()`（service_role），角色校验在 route 层完成
- fetchPracticeRows 轻量列查询（不含 report_html，500条上限）
- aggregatePractice：总次数/总时长/学科分布/平均分
- groupByStudent：教师端按学生分组，含最新优缺点分析

### API 与页面
- `GET /api/practice/my`：学生查自己（401未登录/403非学生）
- `GET /api/practice/overview`：教师查全班（403非教师）
- `GET /api/practice/sessions/[id]`：单条详情（含report_html），本人或教师可读
- `/practice` 学生端学情页：统计卡+学科分布条形图+优缺点分析+记录列表+报告弹窗（iframe沙箱渲染）
- `/teacher` 教师端总览：全班统计+学生卡片（可展开完整历史）+最新优缺点；教师登录后强制跳转此页（不可见首页/模拟授课），离开仅提供退出登录
- 入口：学生首页顶栏跳 /practice、下课报告页保存提示链接；学情页/报告页自带返回首页链接，会话徽章仅保留登出

### 语音交互 (classroom-view.tsx)
- **保持原有VAD逻辑不变**
- Web Audio API 实时音量监控 + 静音检测(阈值25)
- 用户说话 → 停顿1.2秒 → 自动ASR识别发送
- 学生回复时显示彩色气泡对话框（每个学生颜色不同）
- TTS按学生各自的音色播放

### 布局
- **桌面端**: 左侧 w-[320px] 助教面板 + 右侧教室视图
- **移动端**: 全屏教室视图，左栏收起为顶部按钮
- **气泡对话框**: 每个学生独特颜色，出现在该学生头顶位置

## 构建与测试命令

```bash
pnpm install      # 安装依赖
pnpm dev          # 开发模式
pnpm build        # 生产构建
pnpm lint         # ESLint检查
pnpm ts-check     # TypeScript类型检查
```

### 学情模块端到端回归测试

```bash
pnpm tsx scripts/e2e-practice-test.ts   # 需 dev 服务运行中
pnpm tsx scripts/e2e-report-chart-test.ts  # 下课报告 SVG 图表注入回归测试
```

- 自动创建临时学生/教师账号（@e2e-test.local）→ 构造真实会话 Cookie → 全链路验证（数据查询/角色隔离/页面渲染/end-class 落库+saved 事件）→ 自动清理测试数据与账号
- ⚠️ 所有 LLMClient 调用（含非流式 invoke）必须显式传 model（如 doubao-seed-1-8-251228），SDK 默认模型已停运，缺省会报模型不存在

## 开发规范

### 编码规范
- 默认按 TypeScript `strict` 心智写代码
- 禁止隐式 `any` 和 `as any`
- 函数参数、返回值应有明确类型
- 清理未使用的变量和导入

### 集成服务
- **LLM**: 使用 `coze-coding-dev-sdk` 的 `LLMClient`，默认模型 `doubao-seed-1-8-251228`
- **TTS**: 使用 `TTSClient`，支持按学生ID切换音色（5女+5男共10种）
- **ASR**: 使用 `ASRClient`，支持URL和Base64输入
- 所有SDK调用必须在后端(route.ts)中执行，禁止暴露到前端

### 关键注意事项
- 流式聊天必须使用SSE协议，前端用`ReadableStream`读取
- 多学生对话通过JSON格式解析实现多角色输出
- 语音输入逻辑(classroom-view.tsx中的VAD)不可修改
- TTS API接受speakerId参数来选择对应学生的音色
