(function () {
  "use strict";

  var MAX_DOCS = 60;
  var MAX_FILE_SIZE = 50 * 1024 * 1024;
  var MAX_TOTAL_SIZE = 300 * 1024 * 1024;
  var MAX_PAGES_PER_DOC = 300;
  var HISTORY_KEY = "gapMinerHistoryStaticV1";


  var FAILURE_LABELS = {
    parse_error: "PDF 解析失败（可能损坏）",
    no_text: "无文本层（扫描件；在线版不做 OCR）",
    too_large: "文件超过 50MB",
    too_many_pages: "页数超过 300 页"
  };
  var EMPTY = {
    G1: "本批文献未找到含『未来研究/进一步研究/局限』等线索的句子。可能原因：文献未讨论局限，或 PDF 文本层不足。",
    G2: "未发现同时满足主题≥3篇、维度≥3篇且共现为0的组合。可能原因：本批文献主题过于集中，或扫描件未识别。",
    G3: "未找到同时含方法/数据词与局限线索（如『缺乏/无法/未考虑』）的句子。",
    G4: "未找到方向相反且结果变量一致的结论对。",
    topics: "本类无可生成题目的缺口。",
    failures: "本批没有解析失败的文件。"
  };
  var TYPES = {
    G1: { label: "作者自述型", hint: "未来研究 / 局限 / 尚未", criteria: "命中「未来研究、进一步研究、局限、尚未」等线索词的句子，按主题词聚类，每簇至少 2 句。" },
    G2: { label: "主题空白型", hint: "主题 × 维度覆盖空白", criteria: "标题+前两页匹配主题与维度词典；主题≥3篇、维度≥3篇且共现为0为主候选；覆盖统计与代表原文分开显示。" },
    G3: { label: "方法/数据型", hint: "方法 / 数据 / 样本限制", criteria: "同一句内方法/数据词与局限线索共现；纯描述句排除。" },
    G4: { label: "结论矛盾型", hint: "方向相反 / 零效应", criteria: "结论线索句中的方向词；不同文献、同一结果变量、方向相反或一正一零才配对；否定窗口按零效应处理。" }
  };

  var state = {
    docs: [],
    selected: new Set(),
    scanned: false,
    processing: false,
    analyzing: false,
    result: null,
    jobDone: false,
    expanded: { G1: false, G2: false, G3: false, G4: false },
    history: [],
    historyActive: null,
    lastFiles: [],
    lastAction: null
  };

  if (window.pdfjsLib) {
    window.pdfjsLib.GlobalWorkerOptions.workerSrc = "./vendor/pdf.worker.mjs";
  }

  function $(id) { return document.getElementById(id); }
  function el(tag, className, text) {
    var node = document.createElement(tag);
    if (className) { node.className = className; }
    if (text !== undefined && text !== null) { node.textContent = String(text); }
    return node;
  }
  function clearNode(node) { while (node && node.firstChild) { node.removeChild(node.firstChild); } }
  function toast(message) {
    var node = $("toast");
    node.textContent = message;
    node.classList.add("show");
    clearTimeout(node._timer);
    node._timer = setTimeout(function () { node.classList.remove("show"); }, 2600);
  }
  function showError(message, retryable) {
    var bar = $("errorBar");
    bar.textContent = message;
    bar.classList.add("show");
    $("errorActions").hidden = !retryable;
    bar.scrollIntoView({ behavior: "smooth", block: "center" });
  }
  function clearError() {
    $("errorBar").textContent = "";
    $("errorBar").classList.remove("show");
    $("errorActions").hidden = true;
  }
  function setStep(n) {
    $("steps").dataset.step = String(n);
    Array.prototype.forEach.call($("steps").children, function (li) {
      var k = Number(li.dataset.n);
      li.classList.toggle("active", k === n);
      li.classList.toggle("done", k < n);
    });
  }
  function formatBytes(bytes) {
    if (bytes === null || bytes === undefined) { return "—"; }
    if (bytes >= 1024 * 1024) { return (bytes / 1024 / 1024).toFixed(1) + " MB"; }
    if (bytes >= 1024) { return Math.round(bytes / 1024) + " KB"; }
    return bytes + " B";
  }
  function formatElapsed(seconds) { return seconds === null || seconds === undefined ? "—" : seconds + " 秒"; }
  function updateControls() {
    var busy = state.processing || state.analyzing;
    var okSelected = state.docs.filter(function (doc) {
      return state.selected.has(doc.id) && doc.status === "ok";
    }).length;
    $("sampleBtn").disabled = busy;
    $("fileInput").disabled = busy;
    $("dropzone").classList.toggle("disabled", busy);
    $("dropzone").setAttribute("aria-disabled", busy ? "true" : "false");
    $("startBtn").disabled = busy || !state.scanned || okSelected === 0;
    $("clearBtn").disabled = busy;
    $("clearBtn2").disabled = busy;
    $("exportBtn").disabled = busy || !state.result;
    $("selectAllBtn").disabled = busy || !state.scanned || state.docs.length === 0;
    $("selectNoneBtn").disabled = busy || !state.scanned || state.docs.length === 0;
    $("invertBtn").disabled = busy || !state.scanned || state.docs.length === 0;
    Array.prototype.forEach.call($("fileBody").querySelectorAll("input[type=checkbox]"), function (box) {
      box.disabled = busy;
    });
    var hint = $("readyHint");
    if (state.analyzing) { hint.textContent = "分析中…"; }
    else if (state.processing) { hint.textContent = "正在读取 PDF…"; }
    else if (!state.scanned) { hint.textContent = "请先上传并勾选文献"; }
    else if (!okSelected) { hint.textContent = "请勾选至少 1 篇可解析 PDF"; }
    else { hint.textContent = "已选 " + okSelected + " 篇可解析"; }
  }
  function setFileList() {
    state.scanned = state.docs.length > 0;
    state.folderLabel = "本次上传（" + state.docs.filter(function (d) { return d.status === "ok"; }).length + " 篇）";
    $("folderLabel").textContent = state.folderLabel + " · 共 " + state.docs.length + " 个文件";
    $("fileSection").hidden = false;
    showPanel("fileSection");
    $("resultsSection").hidden = true;
    $("progressWrap").hidden = true;
    renderFiles();
    updateSelection();
    var ok = state.docs.filter(function (d) { return d.status === "ok"; }).length;
    var failed = state.docs.length - ok;
    $("truncNote").textContent = "共 " + state.docs.length + " 个 PDF：可解析 " + ok + " 个，失败 " + failed + " 个。";
    $("excludedBox").hidden = true;
    $("scanStatus").textContent = "已读取 " + state.docs.length + " 个 PDF，其中可解析 " + ok + " 个。";
    setStep(2);
    updateControls();
    setTimeout(function () {
      if (!$("fileSection").hidden) {
        $("fileSection").scrollIntoView({ behavior: "smooth", block: "start" });
      }
    }, 80);
  }
  function renderFiles() {
    var body = $("fileBody");
    clearNode(body);
    state.docs.forEach(function (doc) {
      var tr = document.createElement("tr");
      var checked = state.selected.has(doc.id);
      if (checked) { tr.className = "selected"; }
      var checkCell = document.createElement("td");
      var box = document.createElement("input");
      box.type = "checkbox";
      box.className = "check";
      box.checked = checked;
      box.setAttribute("data-doc-id", doc.id);
      box.setAttribute("aria-label", "选择 " + doc.name);
      checkCell.appendChild(box);
      tr.appendChild(checkCell);
      var nameCell = document.createElement("td");
      var name = el("span", "ev-file", doc.name);
      name.title = doc.name;
      nameCell.appendChild(name);
      tr.appendChild(nameCell);
      tr.appendChild(el("td", "mono", doc.status === "ok" ? doc.pageCount : "—"));
      tr.appendChild(el("td", "mono", formatBytes(doc.size)));
      var statusCell = document.createElement("td");
      if (doc.status === "ok") {
        statusCell.appendChild(el("span", "status ok", "可解析"));
      } else {
        var status = el("span", "status fail", "不可解析");
        status.title = FAILURE_LABELS[doc.error] || "解析失败";
        statusCell.appendChild(status);
      }
      tr.appendChild(statusCell);
      body.appendChild(tr);
    });
  }
  function updateSelection() {
    $("selCount").textContent = "已选 " + state.selected.size + " / 共 " + state.docs.length + " 个";
    updateControls();
    Array.prototype.forEach.call($("fileBody").children, function (tr, index) {
      var doc = state.docs[index];
      if (!doc) { return; }
      var box = tr.querySelector("input[type=checkbox]");
      var on = state.selected.has(doc.id);
      if (box) { box.checked = on; }
      tr.classList.toggle("selected", on);
    });
  }
  function currentOkDocs() {
    return state.docs.filter(function (doc) {
      return state.selected.has(doc.id) && doc.status === "ok";
    });
  }

  async function extractPdf(file) {
    if (!window.pdfjsLib) { throw new Error("PDF 解析组件未加载，请刷新页面后重试。"); }
    var buffer = await file.arrayBuffer();
    var pdf = await window.pdfjsLib.getDocument({ data: buffer, isEvalSupported: false, cMapUrl: "./vendor/cmaps/", cMapPacked: true, standardFontDataUrl: "./vendor/standard_fonts/", wasmUrl: "./vendor/wasm/" }).promise;
    var totalPages = pdf.numPages;
    var limit = Math.min(totalPages, MAX_PAGES_PER_DOC);
    var pages = [];
    try {
      for (var i = 1; i <= limit; i += 1) {
        var page = await pdf.getPage(i);
        var content = await page.getTextContent();
        var text = "";
        content.items.forEach(function (item) {
          var str = item.str || "";
          if (!str) { return; }
          if (text && /[A-Za-z0-9]$/.test(text) && /^[A-Za-z0-9]/.test(str)) { text += " "; }
          text += str;
        });
        pages.push(text);
        if (i % 10 === 0) { await new Promise(function (resolve) { setTimeout(resolve, 0); }); }
      }
    } finally {
      try { await pdf.destroy(); } catch (error) { /* 忽略 */ }
    }
    return { pages: pages, pageCount: totalPages };
  }

  async function handleFiles(fileList) {
    if (state.processing || state.analyzing) { return; }
    clearError();
    var files = Array.prototype.slice.call(fileList || []);
    if (!files.length) { return; }
    var pdfs = files.filter(function (file) { return /\.pdf$/i.test(file.name); });
    if (!pdfs.length) { showError("请选择 PDF 文件。"); return; }
    if (pdfs.length !== files.length) {
      toast("已忽略 " + (files.length - pdfs.length) + " 个非 PDF 文件");
    }
    if (pdfs.length > MAX_DOCS) {
      showError("在线版一次最多读取 " + MAX_DOCS + " 篇 PDF；请分批上传。");
      return;
    }
    for (var i = 0; i < pdfs.length; i += 1) {
      if (pdfs[i].size > MAX_FILE_SIZE) {
        showError("单个文件不能超过 50MB：" + pdfs[i].name);
        return;
      }
    }
    var total = pdfs.reduce(function (sum, file) { return sum + file.size; }, 0);
    if (total > MAX_TOTAL_SIZE) {
      showError("在线版单次总量不能超过 300MB；请分批上传。");
      return;
    }
    state.lastFiles = pdfs.slice();
    state.lastAction = "upload";
    await ingestFiles(pdfs);
  }

  async function ingestFiles(files) {
    state.processing = true;
    state.docs = [];
    state.selected = new Set();
    state.result = null;
    state.jobDone = false;
    clearFileState(false);
    setStep(1);
    updateControls();
    var failures = [];
    for (var i = 0; i < files.length; i += 1) {
      var file = files[i];
      $("scanStatus").textContent = "正在读取 " + (i + 1) + " / " + files.length + "：" + file.name;
      await new Promise(function (resolve) { setTimeout(resolve, 0); });
      if (file.size > MAX_FILE_SIZE) {
        failures.push({ name: file.name, size: file.size, reason: "too_large" });
        continue;
      }
      try {
        var extracted = await extractPdf(file);
        var text = extracted.pages.join("");
        if (!text.replace(/\s+/g, "")) {
          failures.push({ name: file.name, size: file.size, reason: "no_text" });
          continue;
        }
        if (extracted.pageCount > MAX_PAGES_PER_DOC) {
          failures.push({ name: file.name, size: file.size, reason: "too_many_pages" });
          continue;
        }
        state.docs.push({
          id: "doc-" + i + "-" + file.size,
          name: file.name,
          size: file.size,
          pages: extracted.pages,
          pageCount: extracted.pageCount,
          status: "ok",
          error: "",
          url: URL.createObjectURL(file)
        });
      } catch (error) {
        failures.push({ name: file.name, size: file.size, reason: "parse_error" });
      }
    }
    failures.forEach(function (failure, index) {
      state.docs.push({
        id: "fail-" + index + "-" + failure.size,
        name: failure.name,
        size: failure.size,
        pages: [],
        pageCount: 0,
        status: "failed",
        error: failure.reason,
        url: ""
      });
    });
    state.selected = new Set(state.docs.map(function (doc) { return doc.id; }));
    state.processing = false;
    setFileList();
    if (!state.docs.some(function (doc) { return doc.status === "ok"; })) {
      showError("没有可解析的 PDF。在线版暂不提供 OCR；请上传有文本层的 PDF。", true);
    } else {
      toast("已读取 " + state.docs.length + " 个 PDF");
    }
  }

  var BACKEND_API_BASE = "https://81.70.167.12/gap";

  async function apiJson(path, options) {
    var resp = await fetch(BACKEND_API_BASE + path, options);
    var data = null;
    try { data = await resp.json(); } catch (error) { data = null; }
    if (!resp.ok) {
      var msg = data && data.error && data.error.message
        ? data.error.message : "后端请求失败（HTTP " + resp.status + "）";
      throw new Error(msg);
    }
    return data;
  }

  async function analyzeOnBackend(okDocs, report) {
    var wanted = {};
    okDocs.forEach(function (doc) { wanted[doc.name] = doc.id; });
    var files = (state.lastFiles || []).filter(function (file) { return wanted[file.name]; });
    if (!files.length) { throw new Error("找不到原始文件，请重新上传后再分析。"); }

    report("上传文件到后端", 12);
    var form = new FormData();
    files.forEach(function (file) { form.append("files", file, file.name); });
    var scan = await apiJson("/api/upload", { method: "POST", body: form, cache: "no-store" });

    report("服务端解析中", 35);
    var selected = (scan.docs || []).filter(function (doc) { return wanted[doc.filename]; })
      .map(function (doc) { return doc.doc_id; });
    if (!selected.length) { throw new Error("后端未识别所选文件。"); }

    var started = await apiJson("/api/analyze", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        scan_id: scan.scan_id,
        selected_ids: selected,
        llm: { enabled: false }
      }),
      cache: "no-store"
    });

    var jobId = started.job_id;
    var job = null;
    while (true) {
      job = await apiJson("/api/jobs/" + encodeURIComponent(jobId), { cache: "no-store" });
      if (job.status === "done") { break; }
      if (job.status === "error") {
        var detail = job.errors && job.errors[0] && job.errors[0].message
          ? job.errors[0].message : "未知错误";
        throw new Error("后端分析失败：" + detail);
      }
      var pct = 35 + Math.round(60 * (job.total ? job.processed / job.total : 0));
      report(job.stage || "服务端分析中", pct);
      await new Promise(function (resolve) { setTimeout(resolve, 500); });
    }

    report("整理结果", 98);
    var result = job.result || {};
    var localIdByName = {};
    okDocs.forEach(function (doc) { localIdByName[doc.name] = doc.id; });

    function remapEvidence(list) {
      (list || []).forEach(function (evidence) {
        if (evidence && evidence.filename && localIdByName[evidence.filename]) {
          evidence.doc_id = localIdByName[evidence.filename];
        }
      });
    }
    Object.keys(result.gaps_by_type || {}).forEach(function (type) {
      remapEvidence(result.gaps_by_type[type]);
    });
    (result.topics || []).forEach(function (topic) { remapEvidence(topic.evidence); });
    (result.failures || []).forEach(function (failure) {
      var name = failure.rel_path || failure.filename;
      if (name && localIdByName[name]) { failure.doc_id = localIdByName[name]; }
    });

    var pages = {};
    (scan.docs || []).forEach(function (doc) {
      var key = localIdByName[doc.filename] || doc.doc_id;
      pages[key] = doc.pages || 0;
    });
    result.doc_pages = pages;
    result.folder_label = state.folderLabel;
    result.backend_used = true;
    result.api_base = BACKEND_API_BASE;
    result.generated_at_display = result.generated_at_display || new Date().toLocaleString("zh-CN");
    return result;
  }

  async function startAnalysis() {
    if (state.processing || state.analyzing) { return; }
    clearError();
    var okDocs = currentOkDocs();
    if (!okDocs.length) {
      showError("请至少勾选 1 篇可解析的 PDF。");
      return;
    }
    state.lastAction = "analyze";
    state.analyzing = true;
    state.result = null;
    state.jobDone = false;
    $("resultsSection").hidden = true;
    $("progressWrap").hidden = false;
    $("progressBar").removeAttribute("value");
    $("progressBar").value = 0;
    $("stagePill").textContent = "抽取证据";
    $("progressPct").textContent = "0%";
    $("progressCount").textContent = "已处理 0 / " + okDocs.length + " 篇";
    $("currentFile").textContent = "—";
    setStep(2);
    updateControls();
    try {
      var result = await analyzeOnBackend(okDocs, function (stage, pct) {
        $("stagePill").textContent = stage;
        $("progressPct").textContent = pct + "%";
        $("progressBar").value = pct;
        $("progressCount").textContent = "已处理 " + okDocs.length + " / " + okDocs.length + " 篇";
      });
      state.result = result;
      state.jobDone = true;
      state.analyzing = false;
      $("progressWrap").hidden = true;
      state.historyActive = addHistory(result);
      renderHistory();
      renderResult(result, false);
      setStep(3);
      $("resultsSection").scrollIntoView({ behavior: "smooth", block: "start" });
    } catch (error) {
      state.analyzing = false;
      $("progressWrap").hidden = true;
      showError("分析失败：" + (error && error.message ? error.message : error), true);
      updateControls();
    }
  }

  function renderStats(result) {
    var stats = result.stats || {};
    var grid = $("statGrid");
    clearNode(grid);
    var items = [
      ["文献", stats.docs_total === undefined ? "—" : stats.docs_total, ""],
      ["成功解析", stats.docs_ok === undefined ? "—" : stats.docs_ok, "ok"],
      ["解析失败", stats.docs_failed === undefined ? "—" : stats.docs_failed, "fail"],
      ["缺口", stats.gaps_total === undefined ? "—" : stats.gaps_total, "accent"],
      ["题目", stats.topics_total === undefined ? "—" : stats.topics_total, "accent"],
      ["用时", formatElapsed(stats.elapsed_seconds), ""]
    ];
    items.forEach(function (item) {
      var card = el("div", "stat " + item[2]);
      card.appendChild(el("div", "v", item[1]));
      card.appendChild(el("div", "l", item[0]));
      grid.appendChild(card);
    });
  }
  function renderResult(result, failed) {
    state.result = result;
    $("resultsSection").hidden = false;
    var stats = result.stats || {};
    $("resSub").textContent = (result.folder_label || state.folderLabel || "本次上传")
      + (failed ? " · 分析失败" : " · 分析完成") + " · 用时 " + formatElapsed(stats.elapsed_seconds);
    renderStats(result);
    var notes = [];
    notes.push("后端版：Flask + " + (result.engine_version || "—") + " / " + (result.rules_version || "—"));
    notes.push("文件已提交到后端临时处理，任务结束后清理");
    var warnings = result.warnings || [];
    var lowText = warnings.filter(function (w) { return w.code === "low_text"; }).length;
    if (lowText > 0) { notes.push("有 " + lowText + " 篇文本较少，结果可能不稳"); }
    if (stats.docs_failed > 0) { notes.push("有 " + stats.docs_failed + " 个文件解析失败，见失败清单"); }
    $("resultNote").textContent = notes.join("。");
    renderGaps(result.gaps_by_type || {});
    renderTopics(result.topics || []);
    renderFailures(result.failures || []);
    updateControls();
  }
  function renderGaps(gapsByType) {
    var host = $("gapBlocks");
    clearNode(host);
    ["G1", "G2", "G3", "G4"].forEach(function (type) {
      var gaps = gapsByType[type] || [];
      var block = el("div", "type-block");
      var head = el("div", "type-head");
      head.appendChild(el("span", "badge " + type, type + " " + TYPES[type].label));
      head.appendChild(el("span", "rule-hint", "识别口径：" + TYPES[type].hint));
      head.appendChild(el("span", "ev-count", gaps.length + " 条"));
      block.appendChild(head);
      var criteria = document.createElement("details");
      criteria.className = "criteria";
      criteria.appendChild(el("summary", "", "识别口径说明"));
      criteria.appendChild(el("p", "", TYPES[type].criteria));
      block.appendChild(criteria);
      if (!gaps.length) {
        block.appendChild(el("div", "empty", EMPTY[type]));
        host.appendChild(block);
        return;
      }
      var list = el("div", "gap-list");
      var cards = [];
      gaps.slice(0, 6).forEach(function (gap, index) {
        var card = renderGapCard(type, gap);
        if (index >= 3) { card.hidden = true; }
        cards.push(card);
        list.appendChild(card);
      });
      block.appendChild(list);
      addExpandButton(block, type, cards);
      var truncated = gaps[0] && gaps[0].truncated_count ? gaps[0].truncated_count : 0;
      if (truncated > 0) { block.appendChild(el("p", "small", "另有 " + truncated + " 条未展示（每类最多 6 条）。")); }
      host.appendChild(block);
    });
  }
  function renderGapCard(type, gap) {
    var card = el("article", "gap-card " + type);
    var top = el("div", "gap-top");
    top.appendChild(el("span", "badge " + type, type + " " + TYPES[type].label));
    top.appendChild(el("span", "candidate" + (type === "G2" || type === "G4" ? "" : " rule"),
      gap.caveat || (type === "G2" || type === "G4" ? "候选，需人工核对" : "基于规则抽取，需核对原文")));
    top.appendChild(el("span", "ev-count", "证据 " + (gap.evidence || []).length + " 条"));
    card.appendChild(top);
    card.appendChild(el("h4", "", gap.title || ""));
    card.appendChild(el("p", "gap-desc", gap.description || ""));
    if (type === "G2") {
      var coverage = renderCoverage(gap);
      if (coverage) { card.appendChild(coverage); }
      card.appendChild(el("div", "rep-head", "代表原文（仅证明主题存在，不是覆盖统计）"));
    }
    (gap.evidence || []).forEach(function (evidence) {
      card.appendChild(renderEvidence(evidence));
    });
    return card;
  }
  function renderCoverage(gap) {
    var stats = gap.coverage_stats;
    if (!stats) { return null; }
    var wrap = el("div");
    var coverage = el("div", "coverage");
    [[stats.topic_docs, "篇涉及主题：" + stats.topic],
      [stats.dimension_docs, "篇涉及维度：" + stats.dimension],
      [stats.cooccur_docs, "篇同时涉及"]].forEach(function (cell) {
      var item = el("div");
      item.appendChild(el("div", "cv mono", cell[0]));
      item.appendChild(el("div", "cl", cell[1]));
      coverage.appendChild(item);
    });
    wrap.appendChild(coverage);
    if (gap.coverage_statement) { wrap.appendChild(el("div", "coverage-note", gap.coverage_statement)); }
    if (gap.coverage_declaration) { wrap.appendChild(el("p", "small", gap.coverage_declaration)); }
    return wrap;
  }
  function renderEvidence(evidence) {
    var box = el("div", "evidence");
    var meta = el("div", "ev-meta");
    var file = el("span", "ev-file", evidence.filename || "");
    file.title = evidence.rel_path || "";
    meta.appendChild(file);
    meta.appendChild(el("span", "ev-page", "p. " + evidence.page + "（PDF 物理页）"));
    meta.appendChild(el("span", "ev-role", evidence.evidence_role === "author_statement" ? "作者自述"
      : evidence.evidence_role === "method_limitation" ? "方法/数据限制"
        : evidence.evidence_role === "topic_presence" ? "主题存在" : "结论方向"));
    if (evidence.cue) { meta.appendChild(el("span", "ev-role", "命中：" + evidence.cue)); }
    if (evidence.direction) { meta.appendChild(el("span", "ev-role", "方向：" + evidence.direction)); }
    if (evidence.negated) { meta.appendChild(el("span", "ev-role", "否定窗口：是")); }
    box.appendChild(meta);
    box.appendChild(el("blockquote", "ev-quote", evidence.quote_display || evidence.quote_raw || ""));
    var actions = el("div", "ev-actions");
    var button = el("button", "link-btn", "查看原文");
    button.type = "button";
    button.setAttribute("data-doc-id", evidence.doc_id || "");
    button.setAttribute("data-page", String(evidence.page || 0));
    actions.appendChild(button);
    box.appendChild(actions);
    return box;
  }
  function addExpandButton(block, type, cards) {
    if (cards.length <= 3) { return; }
    var row = el("div", "more-row");
    var button = el("button", "btn small");
    button.type = "button";
    button.textContent = "展开更多（" + (cards.length - 3) + " 条）";
    button.addEventListener("click", function () {
      state.expanded[type] = !state.expanded[type];
      cards.forEach(function (card, index) {
        if (index >= 3) { card.hidden = !state.expanded[type]; }
      });
      button.textContent = state.expanded[type] ? "收起" : "展开更多（" + (cards.length - 3) + " 条）";
    });
    row.appendChild(button);
    block.appendChild(row);
  }
  function renderTopics(topics) {
    var host = $("topicsGrid");
    clearNode(host);
    if (!topics.length) { host.appendChild(el("div", "empty", EMPTY.topics)); return; }
    topics.forEach(function (topic) {
      var card = el("article", "topic-card");
      card.appendChild(el("span", "t-gap", "对应缺口 " + (topic.gap_id || "")));
      card.appendChild(el("h4", "", topic.title || ""));
      card.appendChild(el("p", "", topic.rationale || ""));
      var chain = el("div", "topic-evidence");
      chain.appendChild(el("div", "small", "证据链"));
      (topic.evidence || []).forEach(function (evidence) {
        var item = el("div", "topic-evidence-item");
        item.appendChild(el("div", "small", (evidence.filename || "") + "，p. " + evidence.page + "（PDF 物理页）"));
        item.appendChild(el("div", "topic-evidence-quote", evidence.quote_display || ""));
        var button = el("button", "link-btn", "查看原文");
        button.type = "button";
        button.setAttribute("data-doc-id", evidence.doc_id || "");
        button.setAttribute("data-page", String(evidence.page || 0));
        item.appendChild(button);
        chain.appendChild(item);
      });
      card.appendChild(chain);
      card.appendChild(el("p", "caveat", topic.caveat || "候选题目，需结合导师意见与文献精读；工具不对选题价值作保证。"));
      host.appendChild(card);
    });
  }
  function renderFailures(failures) {
    var host = $("failList");
    clearNode(host);
    if (!failures || !failures.length) { host.appendChild(el("div", "empty", EMPTY.failures)); return; }
    var list = el("ul", "fail-list");
    failures.forEach(function (failure) {
      var item = document.createElement("li");
      item.appendChild(el("strong", "", failure.rel_path || failure.filename || "未知文件"));
      item.appendChild(document.createTextNode(" — " + (failure.message || FAILURE_LABELS[failure.reason] || "解析失败")));
      list.appendChild(item);
    });
    host.appendChild(list);
  }
  function evidenceMessage(button, message) {
    var container = button.closest(".evidence") || button.closest(".topic-evidence-item");
    if (!container) { return; }
    var msg = container.querySelector(".ev-msg");
    if (!msg) { msg = el("div", "ev-msg"); container.appendChild(msg); }
    msg.textContent = message;
  }
  function openPdf(button) {
    var docId = button.getAttribute("data-doc-id");
    var page = parseInt(button.getAttribute("data-page") || "0", 10);
    var doc = state.docs.filter(function (item) { return item.id === docId; })[0];
    if (!doc || !doc.url) {
      evidenceMessage(button, "原文件已不在当前会话，请重新上传后再核对。");
      return;
    }
    var win = window.open(doc.url + "#page=" + page, "_blank");
    if (!win) { evidenceMessage(button, "浏览器阻止了新标签页，请允许后重试。"); }
  }

  function mdEscape(text) {
    return String(text == null ? "" : text)
      .replace(/\\/g, "\\\\").replace(/\|/g, "\\|")
      .replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/`/g, "\\`");
  }
  function buildMarkdown() {
    var r = state.result;
    if (!r) { return ""; }
    var s = r.stats || {};
    var lines = ["# AI 缺口挖掘分析报告（后端版）", "",
      "- 生成时间：" + new Date().toLocaleString("zh-CN"),
      "- 文献：" + (r.folder_label || "本次上传"),
      "- 统计：文献 " + (s.docs_total || 0) + " 篇；成功解析 " + (s.docs_ok || 0)
        + " 篇；失败 " + (s.docs_failed || 0) + " 篇；缺口 " + (s.gaps_total || 0)
        + " 条；题目 " + (s.topics_total || 0) + " 个；耗时 " + (s.elapsed_seconds || 0) + " 秒",
      "", "> 本报告由后端服务生成；文件仅在处理期内临时保存。G2/G4 为候选，需人工核对。", ""];
    ["G1", "G2", "G3", "G4"].forEach(function (type) {
      var gaps = r.gaps_by_type[type] || [];
      lines.push("## " + type + " " + TYPES[type].label, "");
      if (!gaps.length) { lines.push(EMPTY[type], ""); return; }
      gaps.forEach(function (gap) {
        lines.push("### " + mdEscape(gap.title), "", mdEscape(gap.description), "");
        if (gap.coverage_stats) {
          var c = gap.coverage_stats;
          lines.push("覆盖统计：" + c.topic_docs + " 篇涉及主题「" + mdEscape(c.topic) + "」，"
            + c.dimension_docs + " 篇涉及维度「" + mdEscape(c.dimension) + "」，0 篇同时涉及。"
            + "这是候选空白，不代表学界未研究。", "");
        }
        (gap.evidence || []).forEach(function (ev) {
          lines.push("> " + mdEscape(ev.quote_full || ev.quote_raw), ">",
            "> —— " + mdEscape(ev.rel_path) + "，p. " + ev.page + "（PDF 物理页）", "");
        });
      });
    });
    lines.push("## 研究题目建议", "");
    (r.topics || []).forEach(function (topic) {
      lines.push("### " + mdEscape(topic.title), "", "对应缺口：" + mdEscape(topic.gap_id), "",
        mdEscape(topic.rationale), "", "> " + mdEscape(topic.caveat), "");
    });
    if (r.failures && r.failures.length) {
      lines.push("## 解析失败清单", "");
      r.failures.forEach(function (f) { lines.push("- " + mdEscape(f.rel_path) + " — " + mdEscape(f.message)); });
      lines.push("");
    }
    lines.push("## 方法与局限", "",
      "- 本在线版使用后端 Flask 服务解析 PDF 并抽取候选缺口；未做 OCR。",
      "- G2 的「本批未覆盖」不代表学界未研究；G4 为候选方向差异。",
      "- 结论与选题由用户判断。", "");
    return lines.join("\n");
  }
  function exportMarkdown() {
    if (!state.result) { toast("还没有可导出的结果"); return; }
    var markdown = buildMarkdown();
    var blob = new Blob([markdown], { type: "text/markdown;charset=utf-8" });
    var url = URL.createObjectURL(blob);
    var a = document.createElement("a");
    var d = new Date();
    var pad = function (n) { return String(n).padStart(2, "0"); };
    a.href = url;
    a.download = "缺口分析报告_" + d.getFullYear() + pad(d.getMonth() + 1) + pad(d.getDate())
      + "_" + pad(d.getHours()) + pad(d.getMinutes()) + ".md";
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(function () { URL.revokeObjectURL(url); }, 1000);
    toast("已导出 Markdown");
  }

  function formatHistoryTime(timestamp) {
    try {
      return new Date(timestamp).toLocaleString("zh-CN", { month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit" });
    } catch (error) { return "—"; }
  }
  var activePanel = "inputSection";
  function showPanel(id, focus) {
    activePanel = id;
    ["inputSection", "fileSection", "settingsSection"].forEach(function(panel) {
      var on = panel === id;
      $(panel).hidden = !on;
      var tab = $("tab-" + panel);
      tab.setAttribute("aria-selected", String(on));
      tab.tabIndex = on ? 0 : -1;
      if (on && focus) tab.focus();
    });
    $("fileEmpty").hidden = state.scanned;
  }
  function bindPanels() {
    var tabs = Array.from(document.querySelectorAll("[data-panel]"));
    tabs.forEach(function(tab, index) {
      tab.addEventListener("click", function(){ showPanel(tab.dataset.panel); });
      tab.addEventListener("keydown", function(e){
        var next = e.key === "ArrowRight" ? (index+1)%3 : e.key === "ArrowLeft" ? (index+2)%3 : e.key === "Home" ? 0 : e.key === "End" ? 2 : -1;
        if(next >= 0) {e.preventDefault(); showPanel(tabs[next].dataset.panel, true);}
      });
    });
    $("toSettingsBtn").addEventListener("click", function(){showPanel("settingsSection", true);});
    $("toInputBtn").addEventListener("click", function(){showPanel("inputSection", true);});
    showPanel("inputSection");
  }


  function loadHistory() {
    state.history = [];
    try {
      var raw = localStorage.getItem(HISTORY_KEY);
      var parsed = raw ? JSON.parse(raw) : [];
      if (Array.isArray(parsed)) {
        state.history = parsed.filter(function (e) { return e && e.id && e.result; });
      }
    } catch (error) { state.history = []; }
  }
  function persistHistory() {try {localStorage.setItem(HISTORY_KEY,JSON.stringify(state.history));$("historySaveWarning").textContent="";}catch(e){$("historySaveWarning").textContent="浏览器空间不足，新记录仅在本次页面保留，请导出保存。";}}
  function renderHistory() {
    var has = state.history.length > 0;
    $("historyRail").hidden = false;
    $("appGrid").classList.toggle("has-history", true);
    clearNode($("historyList"));
    $("historyEmpty").hidden = has;
    if (!has) { return; }
    state.history.forEach(function (entry) {
      var item = el("li", "history-item" + (entry.id === state.historyActive ? " active" : ""));
      var open = el("button", "history-open");
      open.type = "button";
      open.setAttribute("data-history-id", entry.id);
      open.appendChild(el("span", "history-time", formatHistoryTime(entry.savedAt)));
      open.appendChild(el("span", "history-title", entry.title || "本次上传"));
      var stats = (entry.result && entry.result.stats) || {};
      open.appendChild(el("span", "history-meta", (stats.docs_total || 0) + " 篇 · "
        + (stats.gaps_total || 0) + " 缺口 · " + (stats.topics_total || 0) + " 题目"));
      item.appendChild(open);
      var del = el("button", "history-del", "×");
      del.type = "button";
      del.setAttribute("data-delete-id", entry.id);
      del.setAttribute("aria-label", "删除这条历史");
      item.appendChild(del);
      $("historyList").appendChild(item);
    });
  }
  function addHistory(result) {
    if (!result) { return null; }
    var id = "h-" + Date.now();
    var entry = { id: id, savedAt: Date.now(), title: result.folder_label || "本次上传", result: result };
    state.history = [entry].concat(state.history.filter(function (e) { return e.id !== id; }));
    persistHistory();
    renderHistory();
    return id;
  }
  function openHistory(id) {
    var entry = state.history.filter(function (e) { return e.id === id; })[0];
    if (!entry) { return; }
    if(state.processing || state.analyzing){toast("请等待当前操作完成");return;}
    state.historyActive = id;
    renderHistory();
    state.result = entry.result;
    state.jobDone = true;
    state.analyzing = false;
    $("progressWrap").hidden = true;
    renderResult(entry.result, false);
    setStep(3);
    $("resultsSection").scrollIntoView({ behavior: "smooth", block: "start" });
  }
  function deleteHistory(id) {
    state.history = state.history.filter(function (e) { return e.id !== id; });
    if (state.historyActive === id) { state.historyActive = null; }
    persistHistory(); renderHistory();
  }
  function clearHistory() {
    if (!state.history.length) { return; }
    if (!window.confirm("清空全部历史报告？此操作不可恢复。")) { return; }
    state.history = []; state.historyActive = null;
    try { localStorage.removeItem(HISTORY_KEY); } catch (error) { /* 忽略 */ }
    renderHistory(); toast("历史报告已清空");
  }

  function clearFileState(resetStatus) {
    state.docs.forEach(function (doc) { if (doc.url) { try { URL.revokeObjectURL(doc.url); } catch (e) { /* 忽略 */ } } });
    state.docs = [];
    state.selected = new Set();
    state.scanned = false;
    state.result = null;
    state.jobDone = false;
    state.expanded = { G1: false, G2: false, G3: false, G4: false };
    $("fileSection").hidden = true;
    showPanel("inputSection");
    $("resultsSection").hidden = true;
    $("progressWrap").hidden = true;
    $("fileBody").innerHTML = "";
    $("gapBlocks").innerHTML = "";
    $("topicsGrid").innerHTML = "";
    $("failList").innerHTML = "";
    $("statGrid").innerHTML = "";
    $("resSub").textContent = "—";
    $("resultNote").textContent = "";
    if (resetStatus) { $("scanStatus").textContent = "尚未上传。拖拽多个 PDF 或点击选择文件；也可使用示例包。"; }
    updateControls();
  }
  function resetAll() {
    if (state.processing || state.analyzing) { return; }
    clearFileState(true);
    state.lastFiles = [];
    state.lastAction = null;
    $("fileInput").value = "";
    $("dropzone").classList.remove("dragover");
    clearError();
    setStep(1);
    $("inputSection").scrollIntoView({ behavior: "smooth", block: "start" });
  }

  async function loadSamples() {
    if (state.processing || state.analyzing) { return; }
    state.lastAction = "sample";
    $("scanStatus").textContent = "正在载入示例文献…";
    var names = [
      "sample_A_ai_employment_positive.pdf",
      "sample_B_ai_employment_negative.pdf",
      "sample_C_ai_wages_skill.pdf",
      "sample_D_migrant_workers_policy.pdf",
      "sample_E_migrant_workers_wages.pdf"
    ];
    try {
      var files = [];
      for (var i = 0; i < names.length; i += 1) {
        var response = await fetch("./samples/" + names[i], { cache: "no-store" });
        if (!response.ok) { throw new Error("示例文件加载失败：" + names[i]); }
        var blob = await response.blob();
        files.push(new File([blob], names[i], { type: "application/pdf" }));
      }
      await handleFiles(files);
    } catch (error) {
      showError(error.message + "（请通过 http/https 打开页面，不要用 file://）", true);
    }
  }

  function bind() {
    var dropzone = $("dropzone");
    var fileInput = $("fileInput");
    dropzone.addEventListener("click", function () {
      if (!state.processing && !state.analyzing) { fileInput.click(); }
    });
    dropzone.addEventListener("keydown", function (event) {
      if ((event.key === "Enter" || event.key === " ") && !state.processing && !state.analyzing) {
        event.preventDefault(); fileInput.click();
      }
    });
    ["dragenter", "dragover"].forEach(function (name) {
      dropzone.addEventListener(name, function (event) {
        event.preventDefault(); event.stopPropagation();
        if (!state.processing && !state.analyzing) { dropzone.classList.add("dragover"); }
      });
    });
    ["dragleave", "dragend"].forEach(function (name) {
      dropzone.addEventListener(name, function (event) {
        event.preventDefault(); dropzone.classList.remove("dragover");
      });
    });
    dropzone.addEventListener("drop", function (event) {
      event.preventDefault(); event.stopPropagation(); dropzone.classList.remove("dragover");
      if (event.dataTransfer && event.dataTransfer.files) { handleFiles(event.dataTransfer.files); }
    });
    document.addEventListener("dragover", function (event) { event.preventDefault(); });
    document.addEventListener("drop", function (event) {
      if (event.target && event.target.closest && event.target.closest("#dropzone")) { return; }
      event.preventDefault();
    });
    fileInput.addEventListener("change", function (event) {
      handleFiles(event.target.files);
      event.target.value = "";
    });
    $("sampleBtn").addEventListener("click", loadSamples);
    $("startBtn").addEventListener("click", startAnalysis);
    $("clearBtn").addEventListener("click", resetAll);
    $("clearBtn2").addEventListener("click", resetAll);
    $("exportBtn").addEventListener("click", exportMarkdown);
    $("retryBtn").addEventListener("click", function () {
      clearError();
      if (state.lastAction === "sample") { loadSamples(); }
      else if (state.lastFiles.length) { ingestFiles(state.lastFiles); }
      else if (state.scanned) { startAnalysis(); }
      else { showError("请重新选择要上传的 PDF。"); }
    });
    $("fileBody").addEventListener("change", function (event) {
      var box = event.target.closest("input[type=checkbox]");
      if (!box) { return; }
      var id = box.getAttribute("data-doc-id");
      if (box.checked) { state.selected.add(id); } else { state.selected.delete(id); }
      var tr = box.closest("tr");
      if (tr) { tr.classList.toggle("selected", box.checked); }
      updateSelection();
    });
    $("selectAllBtn").addEventListener("click", function () {
      state.selected = new Set(state.docs.map(function (doc) { return doc.id; })); updateSelection();
    });
    $("selectNoneBtn").addEventListener("click", function () {
      state.selected = new Set(); updateSelection();
    });
    $("invertBtn").addEventListener("click", function () {
      var next = new Set();
      state.docs.forEach(function (doc) { if (!state.selected.has(doc.id)) { next.add(doc.id); } });
      state.selected = next; updateSelection();
    });
    $("gapBlocks").addEventListener("click", function (event) {
      var button = event.target.closest("button[data-doc-id]");
      if (button) { openPdf(button); }
    });
    $("topicsGrid").addEventListener("click", function (event) {
      var button = event.target.closest("button[data-doc-id]");
      if (button) { openPdf(button); }
    });
    $("historyRail").addEventListener("click", function (event) {
      var open = event.target.closest("[data-history-id]");
      if (open) { openHistory(open.getAttribute("data-history-id")); return; }
      var del = event.target.closest("[data-delete-id]");
      if (del) { deleteHistory(del.getAttribute("data-delete-id")); }
    });
    $("clearHistoryBtn").addEventListener("click", clearHistory);
  }

  bind();
  bindPanels();
  loadHistory();
  renderHistory();
  updateControls();
  setStep(1);
})();
