/* PrivacyGate — 100% browser-side privacy preflight for OOXML documents.
 * No dependencies, no upload, no network. Works on .docx / .xlsx / .pptx.
 * Exposes window.PrivacyGate for agents and registers a WebMCP tool when available.
 */
(function () {
  "use strict";

  const SEV = {
    high: { label: "高危", weight: 30, order: 0 },
    medium: { label: "中危", weight: 10, order: 1 },
    low: { label: "低危", weight: 3, order: 2 },
    info: { label: "提示", weight: 0, order: 3 },
  };
  const SUPPORTED = { docx: "Word 文档", xlsx: "Excel 工作簿", pptx: "PowerPoint 演示文稿" };
  const MAX_FILE_BYTES = 300 * 1024 * 1024;
  const MAX_TOTAL_UNCOMPRESSED = 600 * 1024 * 1024;
  const MAX_ENTRIES = 8000;
  const td = new TextDecoder("utf-8");

  class PrivacyError extends Error {}

  function clip(s, n) {
    s = String(s == null ? "" : s).replace(/\s+/g, " ").trim();
    return s.length > n ? s.slice(0, n) + "…" : s;
  }
  function query(t) {
    return String(t || "").replace(/&amp;/g, "&").replace(/&quot;/g, '"').replace(/&#39;/g, "'");
  }
  function local(name) {
    return name && name.indexOf(":") >= 0 ? name.split(":").pop() : name || "";
  }
  function attr(el, name) {
    if (!el || !el.attributes) return null;
    for (const a of el.attributes) {
      if (local(a.name) === name) return a.value;
    }
    return null;
  }
  function flagOn(v) {
    if (v == null) return true;
    return !["0", "false", "off"].includes(String(v).toLowerCase());
  }
  function parseXml(bytes) {
    if (!bytes) return null;
    let text = td.decode(bytes);
    if (text.charCodeAt(0) === 0xfeff) text = text.slice(1);
    const doc = new DOMParser().parseFromString(text, "application/xml");
    if (doc.getElementsByTagName("parsererror").length) return null;
    return doc.documentElement;
  }
  function allElements(root) {
    return root ? Array.from(root.getElementsByTagName("*")) : [];
  }
  function iterLocal(root, name) {
    return allElements(root).filter((el) => local(el.tagName) === name);
  }
  function collectTexts(root, tags) {
    const want = new Set(tags || ["t"]);
    const out = [];
    for (const el of allElements(root)) {
      if (want.has(local(el.tagName))) {
        const t = (el.textContent || "").trim();
        if (t) out.push(t);
      }
    }
    return out;
  }

  // ---------------------------------------------------------------------------
  // Minimal ZIP reader (stored + raw-deflate via DecompressionStream)
  // ---------------------------------------------------------------------------
  async function inflateRaw(comp) {
    if (typeof DecompressionStream === "undefined") {
      throw new PrivacyError("当前浏览器不支持 DecompressionStream，请使用新版 Chrome / Edge / Firefox 打开本页。");
    }
    let stream;
    try {
      stream = new Blob([comp]).stream().pipeThrough(new DecompressionStream("deflate-raw"));
    } catch (e) {
      throw new PrivacyError("当前浏览器不支持 raw-deflate 解压，请升级浏览器。");
    }
    return new Uint8Array(await new Response(stream).arrayBuffer());
  }

  async function readZip(buffer) {
    const dv = new DataView(buffer);
    const u8 = new Uint8Array(buffer);
    let eocd = -1;
    const min = Math.max(0, u8.length - 22 - 65557);
    for (let i = u8.length - 22; i >= min; i--) {
      if (dv.getUint32(i, true) === 0x06054b50) {
        eocd = i;
        break;
      }
    }
    if (eocd < 0) {
      throw new PrivacyError("文件不是有效的 OOXML 文档（.docx/.xlsx/.pptx）。如果是旧版 .doc/.xls/.ppt、加密文档或纯文本，请先另存为新格式。");
    }
    const count = dv.getUint16(eocd + 10, true);
    const cdOffset = dv.getUint32(eocd + 16, true);
    if (count > MAX_ENTRIES) throw new PrivacyError("文件内部条目过多，已停止体检以防异常文件。");
    let p = cdOffset;
    const files = {};
    let total = 0;
    const decoder = new TextDecoder("utf-8");
    for (let i = 0; i < count; i++) {
      if (p + 46 > u8.length || dv.getUint32(p, true) !== 0x02014b50) {
        throw new PrivacyError("文件损坏或不是有效的 OOXML 压缩包，无法体检。");
      }
      const flags = dv.getUint16(p + 8, true);
      const method = dv.getUint16(p + 10, true);
      const compSize = dv.getUint32(p + 20, true);
      const uncompSize = dv.getUint32(p + 24, true);
      const nameLen = dv.getUint16(p + 28, true);
      const extraLen = dv.getUint16(p + 30, true);
      const commentLen = dv.getUint16(p + 32, true);
      const localOff = dv.getUint32(p + 42, true);
      const name = decoder.decode(u8.subarray(p + 46, p + 46 + nameLen));
      p += 46 + nameLen + extraLen + commentLen;
      if (name.endsWith("/")) continue;
      if (name.startsWith("/") || name.includes("\\") || name.split("/").includes("..")) {
        throw new PrivacyError("文件内部包含不安全的路径条目，已拒绝体检。");
      }
      if (flags & 1) throw new PrivacyError("文件是加密的压缩包，无法体检。");
      if (localOff + 30 > u8.length || dv.getUint32(localOff, true) !== 0x04034b50) {
        throw new PrivacyError("文件结构异常，无法定位压缩条目。");
      }
      const lnameLen = dv.getUint16(localOff + 26, true);
      const lextraLen = dv.getUint16(localOff + 28, true);
      const dataStart = localOff + 30 + lnameLen + lextraLen;
      const comp = u8.subarray(dataStart, dataStart + compSize);
      let data;
      if (method === 0) data = comp.slice();
      else if (method === 8) data = await inflateRaw(comp);
      else throw new PrivacyError("文件使用了不支持的压缩方式：" + method);
      total += data.length > 0 ? data.length : uncompSize;
      if (total > MAX_TOTAL_UNCOMPRESSED) throw new PrivacyError("文件解压后体积异常偏大，已停止体检。");
      files[name] = data;
    }
    return files;
  }

  // ---------------------------------------------------------------------------
  // Scanning (mirrors doc-privacy-check privacy_core.py)
  // ---------------------------------------------------------------------------
  function F(o) {
    return Object.assign(
      { code: "", severity: "low", category: "", title: "", detail: "", evidence: [], count: 1, location: "", auto_fix: true },
      o
    );
  }

  function scanMetadata(files) {
    const out = [];
    const names = Object.keys(files);
    const coreRoot = parseXml(files["docProps/core.xml"]);
    if (coreRoot) {
      const vals = {};
      for (const el of allElements(coreRoot).concat([coreRoot])) {
        const t = (el.textContent || "").trim();
        if (t) vals[local(el.tagName)] = t;
      }
      const persons = [];
      if (vals.creator) persons.push("作者：" + vals.creator);
      if (vals.lastModifiedBy) persons.push("最后修改人：" + vals.lastModifiedBy);
      const extras = [];
      [["title", "标题"], ["subject", "主题"], ["description", "备注/描述"], ["keywords", "关键词"], ["category", "分类"]].forEach(([k, label]) => {
        if (vals[k]) extras.push(label + "：" + vals[k]);
      });
      const times = [];
      if (vals.created) times.push("创建于 " + vals.created.slice(0, 19).replace("T", " "));
      if (vals.modified) times.push("修改于 " + vals.modified.slice(0, 19).replace("T", " "));
      if (vals.revision) times.push("修订号 " + vals.revision);
      if (persons.length) {
        out.push(F({
          code: "META_PERSON", severity: "medium", category: "文档属性",
          title: "文档属性暴露作者与最后修改人",
          detail: "文档属性（docProps/core.xml）会随文件原样外发，对方在文件属性里就能看到作者、最后修改人和内部备注。",
          evidence: persons.concat(extras, times), location: "docProps/core.xml",
        }));
      } else if (extras.length) {
        out.push(F({
          code: "META_CORE", severity: "low", category: "文档属性",
          title: "文档属性含标题/备注等描述信息",
          detail: "标题、备注、关键词、分类等属性可能包含内部项目名或流转说明。",
          evidence: extras.concat(times), location: "docProps/core.xml",
        }));
      } else if (times.length) {
        out.push(F({
          code: "META_TIME", severity: "info", category: "文档属性",
          title: "文档属性含创建/修改时间与修订号",
          detail: "时间戳与修订号单独看敏感度低，但可推断文档流转过程。",
          evidence: times, location: "docProps/core.xml",
        }));
      }
    }
    const appRoot = parseXml(files["docProps/app.xml"]);
    if (appRoot) {
      const vals = {};
      for (const el of allElements(appRoot)) {
        const t = (el.textContent || "").trim();
        if (t) vals[local(el.tagName)] = t;
      }
      const hits = [];
      if (vals.Company) hits.push("公司：" + vals.Company);
      if (vals.Manager) hits.push("负责人：" + vals.Manager);
      if (vals.Template) hits.push("模板：" + vals.Template);
      if (hits.length) {
        out.push(F({
          code: "META_APP", severity: "medium", category: "文档属性",
          title: "应用程序属性含公司/负责人/模板信息",
          detail: "app.xml 里常留有公司名、部门负责人或模板路径，容易被忽略但会随文件外发。",
          evidence: hits, location: "docProps/app.xml",
        }));
      }
    }
    const customRoot = parseXml(files["docProps/custom.xml"]);
    if (customRoot) {
      const props = [];
      for (const el of Array.from(customRoot.children || [])) {
        if (local(el.tagName) === "property") {
          const name = attr(el, "name") || "属性";
          const val = (el.textContent || "").trim();
          props.push(name + "：" + clip(val, 60));
        }
      }
      const texts = collectTexts(customRoot, ["t"]);
      if (props.length || texts.length) {
        out.push(F({
          code: "META_CUSTOM", severity: "medium", category: "文档属性",
          title: "含自定义文档属性",
          detail: "自定义属性常被用来存放项目编号、客户名、内部标记等，默认不显示在正文里。",
          evidence: props.length ? props : texts.slice(0, 5).map((t) => clip(t, 60)),
          count: Math.max(1, props.length), location: "docProps/custom.xml",
        }));
      }
    }
    const thumb = names.find((n) => n.startsWith("docProps/thumbnail."));
    if (thumb) {
      out.push(F({
        code: "META_THUMBNAIL", severity: "low", category: "文档属性",
        title: "含内嵌缩略图",
        detail: "文件资源管理器/聊天软件预览可能直接展示缩略图，即使正文已改也可能残留旧内容。",
        evidence: [thumb], location: thumb,
      }));
    }
    return out;
  }

  function scanExternalRels(files, extraHyperlinkNote) {
    const hyper = [];
    const other = [];
    for (const name of Object.keys(files)) {
      if (!name.endsWith(".rels")) continue;
      const root = parseXml(files[name]);
      if (!root) continue;
      const rels = Array.from(root.children || []).filter((el) => local(el.tagName) === "Relationship");
      for (const el of rels) {
        if (attr(el, "TargetMode") !== "External") continue;
        const target = query(attr(el, "Target") || "");
        const type = attr(el, "Type") || "";
        if (type.endsWith("/hyperlink")) {
          if (!hyper.includes(target)) hyper.push(target);
        } else {
          other.push(type.split("/").pop() + ": " + target);
        }
      }
    }
    const out = [];
    if (hyper.length) {
      out.push(F({
        code: "EXTERNAL_HYPERLINK", severity: "medium", category: "外部链接",
        title: "含外部超链接",
        detail: "正文里的超链接可指向内部系统、带追踪参数的地址或临时分享链接，脱离内网后仍会暴露地址本身。",
        evidence: hyper.slice(0, 5).map((t) => "🔗 " + t), count: hyper.length, location: "*.rels",
      }));
    }
    if (other.length) {
      out.push(F({
        code: "EXTERNAL_OTHER", severity: "medium", category: "外部引用",
        title: "含其他外部引用关系",
        detail: "文档还可能引用外部模板、子文档或外链图片；这些关系不会被自动删除，请人工确认。",
        evidence: other.slice(0, 5), count: other.length, location: "*.rels",
        auto_fix: false,
      }));
    }
    return out;
  }

  function scanDocx(files) {
    const names = Object.keys(files);
    const out = [];
    if (!files["word/document.xml"]) throw new PrivacyError("Word 文档缺少 word/document.xml，可能已损坏或不是有效的 .docx 文件。");

    const commentParts = names.filter((n) => n.startsWith("word/comments") || n === "word/people.xml");
    const commentItems = [];
    const commentAuthors = [];
    for (const name of commentParts.filter((n) => n.startsWith("word/comments"))) {
      const root = parseXml(files[name]);
      if (!root) continue;
      for (const el of iterLocal(root, "comment")) {
        const author = attr(el, "author") || "未知";
        if (!commentAuthors.includes(author)) commentAuthors.push(author);
        const text = iterLocal(el, "t").map((e) => e.textContent || "").join("");
        commentItems.push(author + "：“" + clip(text, 70) + "”");
      }
      if (!commentItems.length) {
        const texts = collectTexts(root, ["t"]);
        if (texts.length) commentItems.push("“" + clip(texts[0], 70) + "”");
      }
    }
    if (commentParts.length) {
      const ev = commentItems.slice(0, 3);
      ev.push("批注人：" + (commentAuthors.length ? commentAuthors.join("、") : "未知"));
      out.push(F({
        code: "DOCX_COMMENTS", severity: "high", category: "批注",
        title: "含批注，批注人与批注内容会随文件外发",
        detail: "批注默认对接收方可见（在 Word/WPS 里点“显示批注”即可看到），内部讨论、法务意见往往就藏在里面。",
        evidence: ev, count: Math.max(1, commentItems.length),
        location: commentParts.filter((n) => n.startsWith("word/comments")).join("、"),
      }));
    }

    let insCount = 0, delCount = 0, moveCount = 0;
    const authors = [], delTexts = [], insTexts = [], hiddenRuns = [], headerHits = [], fieldLinks = [];
    const docPartRe = /^word\/(document|header\d*|footer\d*|footnotes|endnotes)\.xml$/;
    for (const name of names.filter((n) => docPartRe.test(n))) {
      const root = parseXml(files[name]);
      if (!root) continue;
      for (const el of allElements(root)) {
        const lt = local(el.tagName);
        if (lt === "ins") {
          const txt = iterLocal(el, "t").map((e) => e.textContent || "").join("").trim();
          if (attr(el, "author") != null || txt) insCount++;
          const a = attr(el, "author");
          if (a && !authors.includes(a)) authors.push(a);
          if (txt) insTexts.push(clip(txt, 60));
        } else if (lt === "del") {
          const txt = allElements(el)
            .filter((e) => ["delText", "t"].includes(local(e.tagName)))
            .map((e) => e.textContent || "")
            .join("")
            .trim();
          if (attr(el, "author") != null || txt) delCount++;
          const a = attr(el, "author");
          if (a && !authors.includes(a)) authors.push(a);
          if (txt) delTexts.push(clip(txt, 70));
        } else if (lt === "moveFrom" || lt === "moveTo") {
          moveCount++;
          const a = attr(el, "author");
          if (a && !authors.includes(a)) authors.push(a);
        } else if (lt === "r") {
          const rpr = Array.from(el.children || []).find((c) => local(c.tagName) === "rPr");
          if (rpr) {
            const marked = allElements(rpr).concat([rpr]).some((c) => {
              const n = local(c.tagName);
              return (n === "vanish" || n === "webHidden") && flagOn(attr(c, "val"));
            });
            if (marked) {
              const txt = iterLocal(el, "t").map((e) => e.textContent || "").join("").trim();
              if (txt) hiddenRuns.push(clip(txt, 70));
            }
          }
        } else if (lt === "instrText") {
          const val = (el.textContent || "").trim();
          const m = val.match(/HYPERLINK\s+"([^"]+)"/i);
          if (m) fieldLinks.push(query(m[1]));
        }
      }
      if (/^word\/(header|footer)\d*\.xml$/.test(name)) {
        for (const text of collectTexts(root, ["t"])) {
          if (/内部|机密|保密|绝密|秘密|请勿外传|禁止外传|内部资料|仅供内部|初稿|草稿/.test(text) && !headerHits.includes(text)) {
            headerHits.push(clip(text, 60));
          }
        }
      }
    }
    if (insCount || delCount || moveCount) {
      const ev = [];
      if (delTexts.length) ev.push("被删除的旧内容：" + delTexts.slice(0, 3).join("；"));
      if (insTexts.length) ev.push("新增的修订内容：" + insTexts.slice(0, 2).join("；"));
      if (authors.length) ev.push("修订人：" + authors.join("、"));
      out.push(F({
        code: "DOCX_TRACKED", severity: "high", category: "修订痕迹",
        title: "含未接受的修订痕迹",
        detail: "开启“修订”后，删除的旧价格/旧条款和插入内容都记录在文档里，对方接受或拒绝修订即可还原全文。",
        evidence: ev, count: insCount + delCount + moveCount, location: "word/document.xml",
      }));
    }
    if (hiddenRuns.length) {
      out.push(F({
        code: "DOCX_HIDDEN_TEXT", severity: "medium", category: "隐藏内容",
        title: "含隐藏文字",
        detail: "隐藏文字默认不显示，但打开“显示隐藏文字”或直接解包 XML 就能看到。",
        evidence: hiddenRuns.slice(0, 3).map((t) => "“" + t + "”"), count: hiddenRuns.length, location: "word/document.xml",
      }));
    }
    if (headerHits.length) {
      out.push(F({
        code: "DOCX_INTERNAL_MARK", severity: "low", category: "内部标记",
        title: "页眉/页脚含“内部/请勿外传”等流转标记",
        detail: "对外发送前请确认这些内部标记是否需要保留或改为正式版本页眉（不会自动删除，避免误改版式）。",
        evidence: headerHits.slice(0, 3), count: headerHits.length, location: "word/header*.xml", auto_fix: false,
      }));
    }
    if (fieldLinks.length) {
      out.push(F({
        code: "DOCX_FIELD_LINK", severity: "low", category: "外部链接",
        title: "正文含 HYPERLINK 域代码链接",
        detail: "域代码超链接不是普通 w:hyperlink 结构，当前版本只提示、不自动清理，建议发送前在 Word 里取消链接或手工确认。",
        evidence: fieldLinks.slice(0, 5).map((t) => "🔗 " + t), count: fieldLinks.length, location: "word/document.xml", auto_fix: false,
      }));
    }
    out.push(...scanExternalRels(files));
    const emb = names.filter((n) => n.startsWith("word/embeddings/"));
    if (emb.length) {
      out.push(F({
        code: "EMBEDDED_OBJECT", severity: "medium", category: "内嵌对象",
        title: "含内嵌对象（可能包含源文件或旧版本数据）",
        detail: "Word 里嵌入的 Excel/PDF/压缩包等对象会原样随文档发出；为避免破坏版式，当前版本只提示、不自动删除。",
        evidence: emb.slice(0, 5), count: emb.length, location: "word/embeddings/", auto_fix: false,
      }));
    }
    return out;
  }

  function normZipPath(base, target) {
    if (!target) return "";
    if (target.startsWith("/")) return target.slice(1);
    const parts = base.split("/").slice(0, -1).concat(target.split("/"));
    const stack = [];
    for (const part of parts) {
      if (!part || part === ".") continue;
      if (part === "..") stack.pop();
      else stack.push(part);
    }
    return stack.join("/");
  }

  function scanXlsx(files) {
    const names = Object.keys(files);
    const out = [];
    const wbRoot = parseXml(files["xl/workbook.xml"]);
    if (!files["xl/workbook.xml"]) throw new PrivacyError("Excel 文件缺少 xl/workbook.xml，可能已损坏。");
    if (!wbRoot) throw new PrivacyError("Excel 工作簿 XML 无法解析，可能已损坏。");
    const relsRoot = parseXml(files["xl/_rels/workbook.xml.rels"]);
    const ridMap = {};
    if (relsRoot) {
      for (const el of Array.from(relsRoot.children || [])) {
        if (local(el.tagName) === "Relationship") {
          ridMap[attr(el, "Id") || ""] = normZipPath("xl/workbook.xml", attr(el, "Target") || "");
        }
      }
    }
    const sheets = iterLocal(wbRoot, "sheet").map((el) => ({
      name: attr(el, "name") || "未命名",
      state: attr(el, "state") || "visible",
      target: ridMap[attr(el, "id") || ""] || "",
    }));
    const nameByTarget = {};
    sheets.forEach((s) => { if (s.target) nameByTarget[s.target] = s.name; });

    const hidden = sheets.filter((s) => s.state === "hidden" || s.state === "veryHidden");
    if (hidden.length) {
      const hasVery = hidden.some((s) => s.state === "veryHidden");
      const ev = hidden.map((s) => "工作表「" + s.name + "」：" + (s.state === "veryHidden" ? "深度隐藏（veryHidden，需 VBA/改设置才能取消）" : "隐藏（右键“取消隐藏”即可看到）"));
      out.push(F({
        code: "XLSX_HIDDEN_SHEETS", severity: hasVery ? "high" : "medium", category: "隐藏内容",
        title: "含隐藏工作表",
        detail: "隐藏/深度隐藏的工作表不会出现在标签栏，但数据完整保留在文件里，接收方取消隐藏或解包即可查看。",
        evidence: ev, count: hidden.length, location: "xl/workbook.xml",
      }));
    }

    const commentParts = names.filter((n) => n.startsWith("xl/comments") || n.startsWith("xl/threadedComments/"));
    const authors = [], items = [];
    for (const name of commentParts) {
      const root = parseXml(files[name]);
      if (!root) continue;
      const legacyAuthors = [];
      for (const el of allElements(root)) {
        const lt = local(el.tagName);
        if (lt === "author" && (el.textContent || "").trim()) legacyAuthors.push(el.textContent.trim());
        else if (lt === "person" && attr(el, "displayName")) legacyAuthors.push(attr(el, "displayName"));
      }
      for (const el of allElements(root)) {
        const lt = local(el.tagName);
        if (lt === "comment" || lt === "threadedComment") {
          let author = "";
          const aid = attr(el, "authorId");
          if (aid != null && /^\d+$/.test(aid) && Number(aid) < legacyAuthors.length) author = legacyAuthors[Number(aid)];
          if (!author) {
            const person = iterLocal(el, "person")[0];
            if (person) author = attr(person, "displayName") || "";
          }
          const text = (el.textContent || "").replace(/\s+/g, " ").trim();
          if (author && !authors.includes(author)) authors.push(author);
          items.push((author || "未知") + "：“" + clip(text, 60) + "”");
        }
      }
      legacyAuthors.forEach((a) => { if (!authors.includes(a)) authors.push(a); });
    }
    if (commentParts.length) {
      const ev = items.slice(0, 3);
      if (authors.length) ev.push("批注人：" + authors.slice(0, 5).join("、"));
      out.push(F({
        code: "XLSX_COMMENTS", severity: "high", category: "批注",
        title: "含批注，批注人与内容会随表格外发",
        detail: "单元格批注常记录内部口径、给同事的说明或保留意见。表格发出去后，对方悬停单元格即可看到。",
        evidence: ev, count: Math.max(1, items.length), location: commentParts.slice(0, 3).join("、"),
      }));
    }

    let hRows = 0, hCols = 0;
    const hWhere = [];
    const sheetFiles = names.filter((n) => /^xl\/worksheets\/sheet\d+\.xml$/.test(n)).sort();
    for (const name of sheetFiles) {
      const root = parseXml(files[name]);
      if (!root) continue;
      let rows = 0, cols = 0;
      for (const el of allElements(root)) {
        const lt = local(el.tagName);
        const hid = (attr(el, "hidden") || "").toLowerCase();
        if (lt === "row" && (hid === "1" || hid === "true")) rows++;
        else if (lt === "col" && (hid === "1" || hid === "true")) cols++;
      }
      if (rows || cols) {
        hRows += rows; hCols += cols;
        hWhere.push((nameByTarget[name] || name) + "：隐藏行 " + rows + "、隐藏列 " + cols);
      }
    }
    if (hRows || hCols) {
      out.push(F({
        code: "XLSX_HIDDEN_ROWCOL", severity: "low", category: "隐藏内容",
        title: "含隐藏行/隐藏列",
        detail: "隐藏行列可能只是排版，也可能是临时藏起来的数据。取消隐藏即可看到，请人工确认内容是否适合外发（不会自动修改，避免破坏表格样式）。",
        evidence: hWhere.slice(0, 5), count: hRows + hCols, location: "xl/worksheets/", auto_fix: false,
      }));
    }
    const extParts = names.filter((n) => n.startsWith("xl/externalLinks/"));
    if (extParts.length) {
      out.push(F({
        code: "XLSX_EXTERNAL_WORKBOOK", severity: "medium", category: "外部链接",
        title: "含外部工作簿链接",
        detail: "工作簿引用了外部 Excel 文件，可能暴露内部共享盘路径、文件名或其他工作簿的缓存数据。",
        evidence: extParts.slice(0, 5), count: extParts.length, location: "xl/externalLinks/",
      }));
    }
    out.push(...scanExternalRels(files));
    return out;
  }

  function scanPptx(files) {
    const names = Object.keys(files);
    const out = [];
    if (!files["ppt/presentation.xml"]) throw new PrivacyError("PowerPoint 文件缺少 ppt/presentation.xml，可能已损坏或不是有效的 .pptx 文件。");
    const presRoot = parseXml(files["ppt/presentation.xml"]);
    const presRels = parseXml(files["ppt/_rels/presentation.xml.rels"]);
    const ridToTarget = {};
    if (presRels) {
      for (const el of Array.from(presRels.children || [])) {
        if (local(el.tagName) === "Relationship") ridToTarget[attr(el, "Id") || ""] = normZipPath("ppt/presentation.xml", attr(el, "Target") || "");
      }
    }
    let slides = [];
    if (presRoot) {
      for (const sldId of iterLocal(presRoot, "sldId")) {
        const target = ridToTarget[attr(sldId, "id") || ""];
        if (target && files[target]) slides.push(target);
      }
    }
    if (!slides.length) slides = names.filter((n) => /^ppt\/slides\/slide\d+\.xml$/.test(n)).sort();
    const hiddenSlides = [];
    slides.forEach((name, i) => {
      const root = parseXml(files[name]);
      if (root && ["0", "false"].includes((attr(root, "show") || "").toLowerCase())) {
        const title = clip(collectTexts(root, ["t"]).filter((t) => !/^\d+$/.test(t))[0] || "无标题", 20);
        hiddenSlides.push("第 " + (i + 1) + " 页「" + title + "」");
      }
    });
    if (hiddenSlides.length) {
      out.push(F({
        code: "PPTX_HIDDEN_SLIDES", severity: "high", category: "隐藏内容",
        title: "含隐藏幻灯片",
        detail: "隐藏幻灯片在放映时不出现，但内容完整保留在文件里，右键“隐藏幻灯片”或解包即可看到，常被用来放备用页/内部页。",
        evidence: hiddenSlides.slice(0, 5), count: hiddenSlides.length, location: "ppt/slides/",
      }));
    }
    const notesItems = [];
    names.filter((n) => /^ppt\/notesSlides\/notesSlide\d+\.xml$/.test(n)).sort().forEach((name) => {
      const root = parseXml(files[name]);
      if (!root) return;
      const texts = collectTexts(root, ["t"]).filter((t) => !/^\d+$/.test(t));
      if (texts.length) notesItems.push(clip(texts.join(" "), 80));
    });
    if (notesItems.length) {
      out.push(F({
        code: "PPTX_NOTES", severity: "high", category: "演讲者备注",
        title: "含演讲者备注",
        detail: "备注只在演讲者视图显示，但会随 PPT 外发；内部口径、底线数字、应答话术经常就写在备注里。",
        evidence: notesItems.slice(0, 3).map((t) => "“" + t + "”"), count: notesItems.length, location: "ppt/notesSlides/",
      }));
    }
    const commentParts = names.filter((n) => n.startsWith("ppt/comments/") || (n.startsWith("ppt/comments") && n.endsWith(".xml")));
    const authorFiles = ["ppt/commentAuthors.xml", "ppt/authors.xml"].filter((n) => files[n]);
    const authors = [], cmItems = [];
    for (const an of authorFiles) {
      const root = parseXml(files[an]);
      if (!root) continue;
      for (const el of allElements(root)) {
        if (["cmAuthor", "author", "person"].includes(local(el.tagName))) {
          const nm = attr(el, "name") || attr(el, "displayName");
          if (nm && !authors.includes(nm)) authors.push(nm);
        }
      }
    }
    for (const name of commentParts) {
      const root = parseXml(files[name]);
      if (!root) continue;
      for (const el of allElements(root)) {
        if (["cm", "comment"].includes(local(el.tagName))) {
          const text = (el.textContent || "").replace(/\s+/g, " ").trim();
          if (text) cmItems.push(clip(text, 70));
        }
      }
    }
    if (commentParts.length || authorFiles.length || cmItems.length) {
      const ev = cmItems.slice(0, 3).map((t) => "“" + t + "”");
      if (authors.length) ev.push("批注人：" + authors.slice(0, 5).join("、"));
      out.push(F({
        code: "PPTX_COMMENTS", severity: "high", category: "批注",
        title: "含批注，批注人与内容会随演示文稿外发",
        detail: "PPT 批注会随文件一起发给对方，评审意见、内部讨论都可能被看到。",
        evidence: ev.length ? ev : ["存在批注部件"],
        count: Math.max(1, cmItems.length || commentParts.length || authorFiles.length),
        location: commentParts.slice(0, 3).join("、") || authorFiles.slice(0, 2).join("、"),
      }));
    }
    out.push(...scanExternalRels(files));
    const emb = names.filter((n) => n.startsWith("ppt/embeddings/"));
    if (emb.length) {
      out.push(F({
        code: "EMBEDDED_OBJECT", severity: "medium", category: "内嵌对象",
        title: "含内嵌对象（可能包含源文件）",
        detail: "演示文稿里嵌入的 Excel/文档/压缩包会随 PPT 发出；当前版本只提示、不自动删除。",
        evidence: emb.slice(0, 5), count: emb.length, location: "ppt/embeddings/", auto_fix: false,
      }));
    }
    return out;
  }

  function buildReport(filename, sizeBytes, ext, findings, warnings) {
    const sorted = findings.slice().sort((a, b) => SEV[a.severity].order - SEV[b.severity].order || a.code.localeCompare(b.code));
    const counts = { high: 0, medium: 0, low: 0, info: 0 };
    let score = 0;
    sorted.forEach((f) => {
      counts[f.severity] = (counts[f.severity] || 0) + 1;
      if (f.severity !== "info") score += SEV[f.severity].weight;
    });
    score = Math.min(100, score);
    const level = counts.high ? "高危" : counts.medium ? "中危" : counts.low ? "低危" : "清洁";
    const icon = { 高危: "🔴", 中危: "🟠", 低危: "🟡", 清洁: "🟢" }[level];
    return {
      filename,
      format: ext,
      format_label: SUPPORTED[ext] || ext,
      size_bytes: sizeBytes,
      generated_at: new Date().toISOString(),
      level, level_icon: icon, score, counts,
      findings: sorted.map((f) => Object.assign({}, f)),
      warnings: warnings || [],
      engine: "PrivacyGate browser scanner v1.0 (mirrors doc-privacy-check privacy_core)",
    };
  }

  async function scanFile(file) {
    if (!file) throw new PrivacyError("请选择一个 .docx / .xlsx / .pptx 文件。");
    const ext = (file.name.split(".").pop() || "").toLowerCase();
    if (!SUPPORTED[ext]) {
      throw new PrivacyError("暂不支持 ." + ext + " 文件，目前支持：.docx（Word）、.xlsx（Excel）、.pptx（PowerPoint）。");
    }
    if (file.size > MAX_FILE_BYTES) throw new PrivacyError("文件超过 300 MB，过大，已停止体检。");
    const buf = await file.arrayBuffer();
    return scanBuffer(buf, file.name, file.size);
  }

  async function scanBuffer(buf, filename, sizeBytes) {
    const ext = (filename.split(".").pop() || "").toLowerCase();
    if (!SUPPORTED[ext]) throw new PrivacyError("暂不支持该文件类型。");
    const files = await readZip(buf);
    let findings = scanMetadata(files);
    if (ext === "docx") findings = findings.concat(scanDocx(files));
    else if (ext === "xlsx") findings = findings.concat(scanXlsx(files));
    else if (ext === "pptx") findings = findings.concat(scanPptx(files));
    return buildReport(filename, sizeBytes, ext, findings, []);
  }

  // ---------------------------------------------------------------------------
  // Markdown export
  // ---------------------------------------------------------------------------
  function reportMarkdown(r) {
    const lines = [];
    lines.push("# PrivacyGate 文档隐私体检报告", "");
    lines.push("- 文件：" + r.filename);
    lines.push("- 格式：" + r.format_label + "（" + r.format + "）");
    lines.push("- 时间：" + r.generated_at);
    lines.push("- 结论：**" + r.level_icon + " " + r.level + "**（风险分 " + r.score + " / 100）");
    lines.push("- 统计：高危 " + r.counts.high + " · 中危 " + r.counts.medium + " · 低危 " + r.counts.low + " · 提示 " + r.counts.info);
    lines.push("", "> 体检在浏览器本地完成，文件未上传到任何服务器。修复请用开源 CLI 生成 `.safe` 副本并复检。", "");
    if (!r.findings.length) {
      lines.push("未发现常见隐私残留。外发前仍建议人工浏览一遍正文。");
    }
    r.findings.forEach((f, i) => {
      lines.push("## " + (i + 1) + ". " + f.title + "（" + SEV[f.severity].label + "）", "");
      lines.push("- 类别：" + f.category + " · 位置：`" + (f.location || "-") + "` · 数量：" + f.count);
      lines.push("- 说明：" + f.detail);
      if (f.evidence && f.evidence.length) {
        lines.push("- 证据：");
        f.evidence.forEach((e) => lines.push("  - " + e));
      }
      lines.push("- 建议：" + (f.auto_fix ? "建议外发前清理（可用 `doc_privacy_sanitize` 自动生成脱敏副本）。" : "该项只提示，需人工确认后再处理。"));
      lines.push("");
    });
    return lines.join("\n");
  }

  // ---------------------------------------------------------------------------
  // UI
  // ---------------------------------------------------------------------------
  const state = { lastReport: null, busy: false };
  const $ = (sel) => document.querySelector(sel);

  function esc(s) {
    return String(s == null ? "" : s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  }

  function renderReport(report) {
    state.lastReport = report;
    const result = $("#result");
    const sevCls = { high: "sev-high", medium: "sev-medium", low: "sev-low", info: "sev-info" };
    const findingHtml = report.findings.length
      ? report.findings.map((f) => `
        <details class="finding ${sevCls[f.severity]}" ${f.severity === "high" ? "open" : ""}>
          <summary>
            <span class="badge ${sevCls[f.severity]}">${esc(SEV[f.severity].label)}</span>
            <span class="finding-title">${esc(f.title)}</span>
            <span class="finding-cat">${esc(f.category)}${f.count > 1 ? " ×" + f.count : ""}</span>
          </summary>
          <div class="finding-body">
            <p>${esc(f.detail)}</p>
            ${f.evidence && f.evidence.length ? `<ul>${f.evidence.map((e) => `<li>${esc(e)}</li>`).join("")}</ul>` : ""}
            <p class="hint">${f.auto_fix ? "可修复：外发前建议清理（开源 CLI 可生成 .safe 副本并自动复检）。" : "仅提示：需人工确认后再处理。"}</p>
          </div>
        </details>`).join("")
      : `<div class="clean-box">🟢 未发现常见隐私残留。外发前仍建议人工把正文看一遍。</div>`;

    result.innerHTML = `
      <div class="report-head">
        <div class="score-ring ${report.score >= 60 ? "danger" : report.score >= 10 ? "warn" : "ok"}">
          <span class="score-num">${report.score}</span><span class="score-max">/100</span>
        </div>
        <div class="report-summary">
          <div class="report-file">${esc(report.filename)} <span class="muted">· ${esc(report.format_label)} · ${(report.size_bytes / 1024).toFixed(1)} KB</span></div>
          <div class="verdict">${esc(report.level_icon)} <strong>${esc(report.level)}</strong>
            <span class="counts">高危 ${report.counts.high} · 中危 ${report.counts.medium} · 低危 ${report.counts.low} · 提示 ${report.counts.info}</span>
          </div>
          <div class="report-actions">
            <button type="button" class="btn ghost" id="copy-json">复制 JSON</button>
            <button type="button" class="btn ghost" id="download-md">下载报告 .md</button>
          </div>
        </div>
      </div>
      <div class="findings">${findingHtml}</div>
      <p class="privacy-note">🔒 本次体检完全在你的浏览器内完成，文件没有离开这台设备。</p>`;

    result.hidden = false;
    const copyBtn = $("#copy-json");
    if (copyBtn) copyBtn.onclick = async () => {
      try {
        await navigator.clipboard.writeText(JSON.stringify(report, null, 2));
        copyBtn.textContent = "已复制 ✓";
        setTimeout(() => (copyBtn.textContent = "复制 JSON"), 1500);
      } catch (e) { copyBtn.textContent = "复制失败"; }
    };
    const dlBtn = $("#download-md");
    if (dlBtn) dlBtn.onclick = () => {
      const blob = new Blob([reportMarkdown(report)], { type: "text/markdown;charset=utf-8" });
      const a = document.createElement("a");
      a.href = URL.createObjectURL(blob);
      a.download = report.filename.replace(/\.[^.]+$/, "") + ".privacy-report.md";
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 2000);
    };
    const target = $("#scanner");
    if (target) target.scrollIntoView({ behavior: "smooth", block: "nearest" });
  }

  function setStatus(text, isError) {
    const el = $("#status");
    if (!el) return;
    el.textContent = text || "";
    el.className = "status" + (isError ? " error" : "");
  }

  async function handleFile(file) {
    if (state.busy) return;
    state.busy = true;
    setStatus("正在本地解析并体检 " + file.name + " …");
    try {
      const report = await scanFile(file);
      renderReport(report);
      setStatus("体检完成，文件未上传。");
    } catch (e) {
      const msg = e instanceof PrivacyError ? e.message : "体检失败：" + (e && e.message ? e.message : e);
      setStatus(msg, true);
      const result = $("#result");
      result.hidden = false;
      result.innerHTML = `<div class="clean-box error-box">⚠️ ${esc(msg)}</div>`;
    } finally {
      state.busy = false;
    }
  }

  async function loadSample(key) {
    const url = "samples/" + key;
    try {
      setStatus("正在载入示例文档 " + key + " …");
      const resp = await fetch(url);
      if (!resp.ok) throw new Error("HTTP " + resp.status);
      const blob = await resp.blob();
      const file = new File([blob], key, { type: blob.type });
      await handleFile(file);
    } catch (e) {
      setStatus("示例载入失败：" + e.message, true);
    }
  }

  function initUI() {
    const input = $("#file-input");
    const drop = $("#drop");
    if (input) {
      input.addEventListener("change", () => {
        if (input.files && input.files[0]) handleFile(input.files[0]);
        input.value = "";
      });
    }
    if (drop) {
      ["dragenter", "dragover"].forEach((ev) => drop.addEventListener(ev, (e) => { e.preventDefault(); drop.classList.add("dragging"); }));
      ["dragleave", "drop"].forEach((ev) => drop.addEventListener(ev, (e) => { e.preventDefault(); drop.classList.remove("dragging"); }));
      drop.addEventListener("drop", (e) => {
        const f = e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0];
        if (f) handleFile(f);
      });
      drop.addEventListener("click", () => input && input.click());
      drop.addEventListener("keydown", (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); input && input.click(); } });
    }
    document.querySelectorAll("[data-sample]").forEach((btn) => {
      btn.addEventListener("click", () => loadSample(btn.dataset.sample));
    });
    const params = new URLSearchParams(location.search);
    const sample = params.get("scan");
    if (sample && ["contract-review.docx", "budget-salary.xlsx", "roadshow-bp.pptx"].includes(sample)) {
      setTimeout(() => loadSample(sample), 150);
    }
  }

  // ---------------------------------------------------------------------------
  // Agent-facing interface
  // ---------------------------------------------------------------------------
  window.PrivacyGate = {
    version: "1.0.0",
    async scanFile(file) { return scanFile(file); },
    async scanArrayBuffer(buffer, filename) { return scanBuffer(buffer, filename, buffer.byteLength); },
    getLastReport() { return state.lastReport; },
    reportToMarkdown(report) { return reportMarkdown(report); },
  };

  // Progressive enhancement: expose the same tool to browser agents via WebMCP when present.
  try {
    if (typeof navigator !== "undefined" && navigator.modelContext && typeof navigator.modelContext.registerTool === "function") {
      navigator.modelContext.registerTool({
        name: "scan_document_privacy",
        description: "在浏览器本地体检 .docx/.xlsx/.pptx 的隐私残留（作者、批注、修订、隐藏内容、外部链接等），返回风险分与发现列表；文件不会上传。",
        inputSchema: {
          type: "object",
          properties: {
            file: { type: "string", description: "本地文件路径或 samples/ 下的示例文件名" },
          },
          required: ["file"],
        },
        execute: async (args) => {
          const file = args && args.file;
          if (!file) return { ok: false, error: "missing file" };
          if (file.startsWith("samples/")) {
            const resp = await fetch(file);
            const blob = await resp.blob();
            return await scanBuffer(await blob.arrayBuffer(), file.split("/").pop(), blob.size);
          }
          return { ok: false, error: "browser agent should upload a File object or point to samples/<name>" };
        },
      });
    }
  } catch (e) {
    /* WebMCP is optional; the UI and window.PrivacyGate still work. */
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", initUI);
  else initUI();
})();
