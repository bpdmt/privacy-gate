# Open Agentic Web Challenge 提交包

> 截止：2027-01-12 00:00 北京时间（2027-01-11 08:00 PT）。以下为可直接粘贴/录屏的提交材料。

## 1. 项目名称

**PrivacyGate — 文档外发前的隐私闸门（Agent-callable, zero-upload）**

## 2. 一句话简介（50 词内）

PrivacyGate is a zero-upload, browser-local privacy preflight for Word/Excel/PowerPoint. It detects author metadata, comments, tracked changes, hidden sheets/slides, speaker notes and external links, and exposes the same capability to browser agents via an open Agent Card, WebMCP tool and JavaScript API.

## 3. 项目链接

- Live site: https://bpdmt.github.io/privacy-gate/
- Auto demo: https://bpdmt.github.io/privacy-gate/?scan=contract-review.docx
- Demo video (44s real screencast, 1280×720 MP4): https://bpdmt.github.io/privacy-gate/demo/privacygate-demo.mp4
- GitHub repo: https://github.com/bpdmt/privacy-gate
- Agent card: https://bpdmt.github.io/privacy-gate/agent-card.json
- Well-known discovery: https://bpdmt.github.io/privacy-gate/.well-known/agent.json

## 4. 长描述（可粘贴 Devpost story）

### Inspiration

The agentic web makes it trivial to hand a document to another person — or another agent — in one click. But the most dangerous things in a file are usually invisible: the author and last-modified-by metadata, comments, tracked changes (deleted old prices are still recoverable), hidden text, very-hidden worksheets, hidden slides, speaker notes, and external links. Existing “privacy checkers” ask you to upload the very document you are trying to protect. We wanted the opposite: a privacy gate that runs where the file already lives — in the browser — and that agents can discover and call like any other web capability.

### What it does

PrivacyGate is a static, open-source website that scans `.docx`, `.xlsx` and `.pptx` files entirely on the visitor's device. Drag a file in and it returns a risk level, a 0–100 score, and a graded list of findings with evidence and fix suggestions. It covers author/company/template metadata, custom properties, thumbnails, comments, tracked insertions/deletions, hidden text, hidden and very-hidden worksheets, hidden rows/columns, hidden slides, speaker notes, external hyperlinks, HYPERLINK fields, external workbook links, embedded objects and internal header marks.

### How we built it

No frameworks, no build step, no backend. `app.js` implements a small ZIP central-directory reader on top of the browser's native `DecompressionStream('deflate-raw')`, then parses OOXML with `DOMParser`. The scanner mirrors the open-source `doc-privacy-check` rule engine, and reports match the Python reference implementation item-for-item on all three built-in samples (contract review DOCX 100, budget XLSX 83, roadshow PPTX 100). All assets are local relative paths; there are zero third-party requests.

### Agentic web angle

The site is more than a human UI. It publishes an Agent Card, a `/.well-known/agent.json` discovery document, `llms.txt`, `agents.md`, an MCP-style tool manifest, an interface contract and a JSON Schema. The page exposes `window.PrivacyGate.scanFile(file)` and registers a WebMCP tool `scan_document_privacy` where the browser supports it. A URL trigger (`?scan=contract-review.docx`) lets any agent open the site and get a ready-made scan. The site is intentionally serverless: zero-upload privacy is the product, and the browser is the runtime.

### Challenges we ran into

OOXML quirks: ZIP entries compressed with raw deflate; comments stored in separate parts; tracked deletions stored as `w:delText`; Excel very-hidden sheets; PowerPoint slide order defined through relationship IDs; filtering false positives in hidden-row detection. We validated parity with the Python reference before shipping.

### Accomplishments

- 100% local scanning with no upload endpoint and no telemetry
- Full docx/xlsx/pptx parity with the Python core on all three samples
- Machine-readable agent surface (Agent Card, well-known discovery, WebMCP, tool manifest, JSON Schema)
- Zero dependencies, zero build, instant load and auto-demo URL

### What's next

- Enrich the remediation path: in-browser `.safe` copy generation and re-scan
- Add a public agent-to-agent demo that passes findings to a review agent
- Optional signed manifests and agent identity binding for the registry entry

### Built with

JavaScript, HTML, CSS, ZIP, OOXML, WebMCP, Agent Cards, GitHub Pages

## 5. 3 分钟演示视频脚本（1920×1080 录屏）

| 时间 | 画面 | 口播/字幕 |
|---|---|---|
| 0:00–0:18 | 打开 https://bpdmt.github.io/privacy-gate/ | “把文档交给任何人、任何 Agent 之前，先过一道隐私闸门。PrivacyGate，开源、零上传、可被 Agent 调用的文档隐私体检站。” |
| 0:18–0:38 | 展示 hero 的 3 个卖点与“为什么可信”侧栏 | “没有服务器，没有上传接口。所有解析都在浏览器里完成，文件不离开这台设备。” |
| 0:38–1:10 | 点“采购合同评审稿”示例；报告出现 100 分高危，展开批注、修订、隐藏文字 | “一份采购合同评审稿，检测出作者、批注、修订旧文、隐藏底价、外部链接……风险分 100。注意修订里被删除的旧报价，对方接受/拒绝修订就能还原。” |
| 1:10–1:35 | 点“预算与调薪表”和“A 轮路演 BP”示例 | “Excel 里能查出深度隐藏工作表和隐藏行列；PPT 里能查出演讲者备注和隐藏幻灯片。三份示例与 Python 版本结果逐项一致。” |
| 1:35–2:05 | 滚动到 For Agents 区域，依次打开 `agent-card.json`、`mcp.json`、`agents.md` | “它不只是给人用的页面：标准路径有 Agent Card、well-known 发现、MCP 风格工具清单和 JSON Schema；页面注册 WebMCP 工具 `scan_document_privacy`。” |
| 2:05–2:35 | 打开 `?scan=contract-review.docx` 自动演示；或展示 console 调用 `window.PrivacyGate.scanFile(file)` | “任何浏览器 Agent 都可以直接调用同一套本地体检能力。URL 带参数就能自动体检，返回稳定的 JSON 报告。” |
| 2:35–3:00 | GitHub 仓库页，高亮 MIT License 与 README 的测试表 | “代码 MIT 开源，纯原生 JS、零依赖、零后端。PrivacyGate：让每一次外发之前，都先过一道隐私闸门。” |

录屏小提示：用 Chrome 无痕窗口 + 125% 缩放；提前打开好 3 个标签页（站点首页、agent-card.json、GitHub 仓库）。确保视频不超过平台上限（Devpost 通常建议 3 分钟内并在 YouTube/Vimeo 公开或 unlisted 上传）。

## 6. 提交前自检清单

- [ ] 仓库 public，README、LICENSE（MIT）可见
- [ ] GitHub Pages 站点可公开访问：`https://bpdmt.github.io/privacy-gate/`
- [ ] 自动演示 URL 可访问：`https://bpdmt.github.io/privacy-gate/?scan=contract-review.docx`
- [ ] Agent Card、well-known、llms.txt、agents.md、mcp.json、interface.json、report.schema.json 均 200
- [x] 演示视频已录制并托管：`demo/privacygate-demo.mp4`（44 秒、1280×720、真实浏览器操作：首页 → 合同体检 100 分 → Excel 83 → PPT → For Agents → 原理）；如需 Devpost 强制 YouTube/Vimeo，可由用户上传同一文件
- [ ] Devpost 表单填写项目链接、仓库链接、视频链接、故事文本、Built with
- [ ] 在 Devpost 官方页核对参赛资格与条款（特别是中国区资格与奖金发放）

## 7. 备注

- Devpost 的细则页在当前网络工具中无法直接打开；报名前请用户登录 Devpost 核对官方 Rules 与提交字段。
- 如需替换为自定义域名或仓库名，更新 `agent-card.json`、`.well-known/agent.json`、`llms.txt`、`agents.md`、`mcp.json`、`interface.json`、`registry.json` 中的 `bpdmt.github.io/privacy-gate` 前缀即可。
