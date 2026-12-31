# PrivacyGate · 文档外发前的隐私闸门

> 一个开源、零上传、**可被 Agent 调用**的文档隐私体检站（Open Agentic Web Challenge 2027 参赛作品）。

把要外发的 Word / Excel / PowerPoint 拖进网页，30 秒查出作者属性、批注、修订旧文、隐藏文字、隐藏/深度隐藏工作表、隐藏行列、隐藏幻灯片、演讲者备注、外部链接、内嵌对象、页眉内部标记等隐私残留。**全部解析在浏览器本地完成，文件不上传、不联网。**

- 在线站点：https://bpdmt.github.io/privacy-gate/
- 自动演示：https://bpdmt.github.io/privacy-gate/?scan=contract-review.docx
- 演示视频（44 秒真实录屏）：https://bpdmt.github.io/privacy-gate/demo/privacygate-demo.mp4
- Agent Card：https://bpdmt.github.io/privacy-gate/agent-card.json

## 为什么做这个

把文件交给同事、客户或任何 AI Agent 之前，肉眼检查几乎一定会漏。最常“外发翻车”的不是正文，而是：

- 文档属性里的**作者、最后修改人、公司、模板路径**
- **批注**里的内部讨论
- **修订痕迹**里被删除的旧报价/旧条款（对方点“接受/拒绝修订”就能还原）
- **隐藏文字**、**深度隐藏工作表**、**隐藏行列**、**隐藏幻灯片**、**演讲者备注**
- **外部超链接 / 外部工作簿 / 内嵌对象**
- 页眉里残留的“内部资料·请勿外传”

现有做法要么靠人眼，要么把敏感文件上传到在线网站。PrivacyGate 的答案：**在浏览器里就地体检，文件不离开设备**。

## 功能

- 支持 `.docx` / `.xlsx` / `.pptx`
- 报告包含：风险等级（高危/中危/低危/清洁）、0–100 风险分、分级发现列表、证据摘录、修复建议
- 可复制 JSON、下载 Markdown 报告
- 三个内置示例一键体验：`contract-review.docx`、`budget-salary.xlsx`、`roadshow-bp.pptx`
- **Agent 接口**：`window.PrivacyGate.scanFile(file)`、WebMCP 工具 `scan_document_privacy`、URL 触发 `?scan=<sample>`
- 机器可读清单：`agent-card.json`、`.well-known/agent.json`、`llms.txt`、`agents.md`、`mcp.json`、`interface.json`、`registry.json`、`report.schema.json`

## 规则来源与一致性

浏览器扫描器逐项复刻了开源离线核心 **doc-privacy-check v1.0.1** 的扫描逻辑（纯 Python 标准库）。三个内置示例的浏览器结果与 Python 参考结果**逐项一致**：

| 示例 | 等级 | 分数 | 高/中/低/提示 | 发现代码 |
|---|---|---|---|---|
| contract-review.docx | 高危 | 100 | 2 / 4 / 2 / 0 | DOCX_COMMENTS, DOCX_TRACKED, DOCX_HIDDEN_TEXT, EXTERNAL_HYPERLINK, META_APP, META_PERSON, DOCX_INTERNAL_MARK, META_THUMBNAIL |
| budget-salary.xlsx | 高危 | 83 | 2 / 2 / 1 / 0 | XLSX_COMMENTS, XLSX_HIDDEN_SHEETS, EXTERNAL_HYPERLINK, META_PERSON, XLSX_HIDDEN_ROWCOL |
| roadshow-bp.pptx | 高危 | 100 | 3 / 2 / 1 / 0 | PPTX_COMMENTS, PPTX_HIDDEN_SLIDES, PPTX_NOTES, EXTERNAL_HYPERLINK, META_PERSON, META_THUMBNAIL |

风险权重：高危 30、中危 10、低危 3、提示 0，封顶 100。

> 浏览器版是只读体检；如需一键生成可外发的 `.safe` 脱敏副本并自动复检，见配套离线核心（`doc_privacy_scan` / `doc_privacy_sanitize` / `doc_privacy_batch_scan`）。

## 技术实现

- **零依赖、零构建**：`index.html` + `styles.css` + `app.js`（单文件原生 JS）
- **纯本地解压**：手写 ZIP Central Directory 解析器，使用浏览器原生 `DecompressionStream('deflate-raw')`
- **纯本地解析**：`DOMParser` 读取 OOXML；不加载任何 CDN、字体或第三方脚本
- **零后端**：GitHub Pages 静态托管；没有上传接口，没有 Cookie、没有埋点
- **兼容**：当前 Chrome / Edge / Firefox（需 `DecompressionStream('deflate-raw')`）

```
privacy-gate/
├── index.html                 # 落地页 + 在线体检 UI + Agent 说明
├── styles.css                 # 样式
├── app.js                     # ZIP 解析 + OOXML 扫描器 + UI + Agent API
├── agent-card.json            # Agent Card
├── .well-known/agent.json     # Agent 发现入口
├── llms.txt / agents.md       # 给 LLM / Agent 的说明
├── mcp.json                   # MCP 风格工具清单（browser WebMCP transport）
├── interface.json             # JS Agent 接口契约
├── registry.json              # 机器可读站点注册表
├── report.schema.json         # 报告 JSON Schema
├── samples/                   # 三个示例文档
├── SUBMISSION.md              # 比赛提交文案 + 3 分钟演示视频脚本
└── LICENSE                    # MIT
```

## 本地运行

```bash
cd privacy-gate
python -m http.server 8791
# 打开 http://127.0.0.1:8791/
# 自动演示：http://127.0.0.1:8791/?scan=contract-review.docx
```

无需安装依赖。任何静态服务器都可以。

## 验证记录

- `node --check app.js` 通过
- 无头 Chrome（headless=new）自动扫描三份示例通过，结果与 Python `doc-privacy-check` 参考结果逐项一致
- 页面无外部请求（所有资源为本地相对路径）

## 隐私边界

- 站点是静态页面：没有后端，因此也不存在服务端存文件的问题。
- 扫描在内存中完成，刷新页面即清空；页面不会写入 localStorage。
- 体检结果仅供外发前自检参考，可能漏报非常规或人为变形的隐私信息，外发前仍建议人工复核。
- `registry.json` 中对 NANDA / World Wide Agentic Web 的引用仅为设计背景与赛事说明，站点运行时**不会**请求这些站点。

## License

MIT
