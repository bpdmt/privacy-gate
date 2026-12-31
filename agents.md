# PrivacyGate for Agents

PrivacyGate is a static, browser-executed agentic website. There is no server API by design: the document stays on the user's device, and the agent calls the page's local JavaScript capability.

## Discover

- Agent card: https://bpdmt.github.io/privacy-gate/agent-card.json
- Well-known discovery: https://bpdmt.github.io/privacy-gate/.well-known/agent.json
- Registry: https://bpdmt.github.io/privacy-gate/registry.json
- MCP-style tool manifest: https://bpdmt.github.io/privacy-gate/mcp.json
- Interface contract: https://bpdmt.github.io/privacy-gate/interface.json
- Report JSON Schema: https://bpdmt.github.io/privacy-gate/report.schema.json

## Call

### 1. Browser agent (WebMCP)
When the browser exposes `navigator.modelContext`, the page registers the tool
`scan_document_privacy`. Allowed input: `{ "file": "samples/<sample>" }`.

### 2. Page JavaScript API
```js
const report = await window.PrivacyGate.scanFile(file);      // File object from an <input>
const report = await window.PrivacyGate.scanArrayBuffer(buf, "contract.docx");
const md     = window.PrivacyGate.reportToMarkdown(report);
```

### 3. Auto-demo URL
Open `https://bpdmt.github.io/privacy-gate/?scan=contract-review.docx`
(`budget-salary.xlsx`, `roadshow-bp.pptx` also supported) to auto-run a scan.

## Output contract

`Report` contains:
- `filename`, `format`, `format_label`, `size_bytes`, `generated_at`
- `level`: 高危 | 中危 | 低危 | 清洁
- `score`: 0–100 (high=30, medium=10, low=3, info=0, capped at 100)
- `counts`: `{high, medium, low, info}`
- `findings[]`: `code, severity, category, title, detail, evidence[], count, location, auto_fix`
- `warnings[]`

## Limits

- Browser scanning is read-only: it reports findings and supports Markdown/JSON export.
- To produce a sanitized `.safe` copy with re-scan, use the companion open-source CLI
  (`doc-privacy-check`, pure Python standard library, offline).
- Browser scanning requires `DecompressionStream('deflate-raw')` (current Chrome, Edge, Firefox).
