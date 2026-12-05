/* 静态版分析引擎：浏览器内 G1–G4 规则 + 证据 + 题目。
 * 输入：docs = [{id, name, pages: [text], pageCount, size}]
 * 输出：{gaps_by_type, topics, warnings}
 */
(function () {
  "use strict";

  var MAX_PER_TYPE = 6;
  var TOPICS_PER_TYPE = 3;
  var MAX_TOPICS = 12;

  var G1_CUES = [
    "未来研究", "进一步研究", "后续研究", "有待进一步", "有待深入", "尚需",
    "亟需", "值得进一步", "研究展望", "未来展望", "局限性", "不足之处",
    "本文的局限", "受限于", "未能", "尚未", "尚不清楚", "仍需",
    "future research", "further research", "further study", "future work",
    "limitation", "limitations", "remain unclear", "remains unclear",
    "has not been", "have not been", "underexplored", "under-explored",
    "call for more", "calls for more", "open question"
  ];
  var METHOD_TERMS = [
    "样本", "数据", "数据库", "年份", "时间跨度", "截面", "面板", "调查",
    "问卷", "样本量", "识别策略", "内生性", "工具变量", "双重差分",
    "断点回归", "测量误差", "指标", "代理变量",
    "sample", "dataset", "data set", "survey", "cross-sectional", "panel",
    "identification", "endogeneity", "instrumental variable",
    "measurement error", "proxy"
  ];
  var LIMITATION_CUES = [
    "单一", "局限", "不足", "缺乏", "无法", "难以", "仅考虑", "未考虑",
    "受限于", "limited", "limitation", "limitations", "lack", "lacks",
    "cannot", "unable", "only consider", "fail to consider", "fails to consider"
  ];
  var G3_FALSE = [
    "识别不足", "弱工具变量", "不可识别检验", "过度识别检验", "lm统计量",
    "lm 统计量", "lm） 统计量", "lm) 统计量", "hansen", "sargan",
    "一阶段系数", "f统计量", "豪斯曼检验", "hausman", "cragg-donald"
  ];
  var BOILERPLATE = [
    "peer-reviewed", "peer reviewed", "not been peer", "nber board",
    "working paper", "preliminary draft", "views expressed",
    "do not necessarily reflect", "corresponding author", "author(s)",
    "all rights reserved", "please cite", "citation", "基金项目",
    "作者简介", "通讯作者", "收稿日期", "中图分类号", "文献标识码",
    "版权所有", "本文得到", "感谢匿名审稿人", "文责自负"
  ];
  var POSITIVE = [
    "显著促进", "显著提高", "显著增加", "显著提升", "显著扩大", "显著为正",
    "促进", "提高", "增加", "提升", "扩大", "正向",
    "significantly increase", "significantly increases", "significantly improved",
    "significantly improve", "increase", "increases", "improved", "improve",
    "raise", "enhance", "positive"
  ];
  var NEGATIVE = [
    "显著降低", "显著减少", "显著抑制", "显著为负", "降低", "减少", "抑制", "负向",
    "significantly decrease", "significantly reduces", "significantly reduce",
    "significantly lower", "decrease", "decreases", "reduced", "reduce",
    "lower", "dampen", "negative"
  ];
  var NULL_CUES = [
    "无显著", "不显著", "没有显著", "无影响", "no significant",
    "not significant", "no effect", "insignificant"
  ];
  var NEGATION = ["不", "未", "没有", "无", "并非", "并未", "不能",
    "not", "no", "never", "cannot", "fail to", "failed to", "fails to"];
  var CONCLUSION_CUES = [
    "本文发现", "研究发现", "研究表明", "结果表明", "估计结果表明", "结论",
    "we find", "we show", "results show", "results indicate", "find that",
    "finds that", "suggest that", "suggests that", "evidence suggests"
  ];
  var GENERIC = new Set([
    "研究", "本文", "文章", "作者", "影响", "作用", "效应", "机制", "分析",
    "结果", "结论", "问题", "关系", "检验", "实证", "数据", "方法", "模型",
    "变量", "水平", "程度", "存在", "具有", "进行", "以及", "同时", "因此",
    "不同", "相关", "显著", "主要", "重要", "基本", "具体", "进一步",
    "关键词", "关键字", "摘要", "引言", "注释", "层面", "工具", "应用",
    "study", "studies", "paper", "papers", "research", "result", "results",
    "effect", "effects", "impact", "analysis", "evidence", "finding",
    "findings", "significant", "increase", "decrease", "positive", "negative",
    "article", "this", "that", "these", "those", "using", "based", "show",
    "shows", "find", "finds", "found", "suggest", "suggests", "conclusion",
    "abstract", "introduction", "method", "methods", "data", "sample",
    "authors", "author", "journal", "volume", "page"
  ]);
  var DIMENSIONS = {
    "就业": ["就业", "employment", "jobs"],
    "就业结构": ["就业结构", "employment structure"],
    "工资/薪资": ["工资", "薪资", "薪酬", "wage", "salary", "pay"],
    "劳动收入份额": ["劳动收入份额", "劳动份额", "labor income share", "labour income share"],
    "技能溢价": ["技能溢价", "skill premium"],
    "劳动时长": ["劳动时长", "劳动时间", "工作时间", "工时", "working hours"],
    "健康": ["健康", "health", "mental health"],
    "职业流动": ["职业流动", "职业转换", "job mobility"],
    "性别差异": ["性别差异", "性别工资差距", "gender gap"],
    "区域差异": ["区域差异", "地区差异", "regional disparity"],
    "企业绩效": ["企业绩效", "企业生产率", "全要素生产率", "firm performance", "productivity"],
    "制造业": ["制造业", "manufacturing"],
    "服务业": ["服务业", "service sector"],
    "女性": ["女性", "women", "female"],
    "青年": ["青年", "年轻人", "youth", "young people"],
    "农民工": ["农民工", "migrant worker", "migrant workers"],
    "高技能": ["高技能", "high-skilled", "high skill"],
    "低技能": ["低技能", "low-skilled", "low skill"],
    "县域": ["县域", "县级", "county"],
    "跨国": ["跨国", "cross-country", "multinational"],
    "美国": ["美国", "United States", "U.S.", "USA"],
    "欧洲": ["欧洲", "Europe"],
    "面板": ["面板", "panel data"],
    "双重差分": ["双重差分", "DID", "difference-in-differences"],
    "工具变量": ["工具变量", "instrumental variable"],
    "机器学习": ["机器学习", "machine learning"],
    "问卷": ["问卷", "questionnaire", "survey"],
    "实验": ["实验", "experiment"]
  };
  var THEMES = {
    "人工智能": /人工智能|生成式\s*AI|生成式人工智能|\bAI\b|artificial intelligence/i,
    "生成式人工智能": /生成式\s*AI|生成式人工智能|generative AI|生成式人工智能/i,
    "大语言模型": /大语言模型|大模型|\bLLM\b|large language model/i,
    "工业机器人": /工业机器人|机器人|industrial robot|\brobot/i,
    "智能化": /智能化|intelligent transformation|smart manufacturing/i
  };

  function escRe(s) { return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"); }
  function hasAny(text, list) {
    var low = String(text || "").toLowerCase();
    return list.some(function (cue) { return low.indexOf(cue.toLowerCase()) >= 0; });
  }
  function findTerms(text, terms) {
    var out = [];
    terms.forEach(function (term) {
      var re = new RegExp(escRe(term), "gi");
      var match;
      while ((match = re.exec(text))) {
        out.push({ term: term, index: match.index });
        if (re.lastIndex === match.index) { re.lastIndex += 1; }
      }
    });
    out.sort(function (a, b) { return a.index - b.index; });
    return out;
  }
  function normalizePage(text) {
    var value = String(text || "").replace(/\s+/g, " ");
    value = value.replace(/([一-鿿])\s+(?=[一-鿿])/g, "$1");
    return value.trim();
  }
  var segmenter = null;
  try {
    segmenter = new Intl.Segmenter("zh", { granularity: "word" });
  } catch (e) { segmenter = null; }
  function tokens(text) {
    var words = [];
    if (segmenter) {
      for (var part of segmenter.segment(String(text || ""))) {
        if (part.isWordLike) { words.push(part.segment); }
      }
    } else {
      words = String(text || "").match(/[一-鿿]{2,4}|[A-Za-z]{3,}/g) || [];
    }
    var out = [];
    words.forEach(function (word) {
      var value = word.toLowerCase().trim();
      if (value.length < 2) { return; }
      if (/^\d+$/.test(value)) { return; }
      if (GENERIC.has(value)) { return; }
      out.push(value);
    });
    return out;
  }
  function tokenSet(text) { return new Set(tokens(text)); }
  function jaccard(a, b) {
    if (!a.size || !b.size) { return 0; }
    var inter = 0;
    a.forEach(function (v) { if (b.has(v)) { inter += 1; } });
    var union = a.size + b.size - inter;
    return union ? inter / union : 0;
  }
  function sharedCount(a, b) {
    var n = 0;
    a.forEach(function (v) { if (b.has(v)) { n += 1; } });
    return n;
  }
  function topTokens(items, limit) {
    var counts = {};
    items.forEach(function (item) {
      item.tokens.forEach(function (token) { counts[token] = (counts[token] || 0) + 1; });
    });
    return Object.keys(counts).sort(function (a, b) {
      return counts[b] - counts[a] || a.localeCompare(b);
    }).slice(0, limit);
  }
  function sentenceList(docs) {
    var list = [];
    docs.forEach(function (doc) {
      (doc.pages || []).forEach(function (page, pageIndex) {
        var text = normalizePage(page);
        var parts = text.split(/(?<=[。！？；])|(?<=[.!?;])\s+/);
        parts.forEach(function (part) {
          var value = part.trim();
          if (value.length < 12 || value.length > 500) { return; }
          list.push({
            docId: doc.id, name: doc.name, page: pageIndex + 1,
            text: value, section: "unknown"
          });
        });
      });
    });
    return list;
  }
  function sentenceKey(s) { return s.docId + "|" + s.page + "|" + s.text; }
  function makeEvidence(sentence, role, cue, extra) {
    var raw = sentence.text;
    var display = raw.length > 300 ? raw.slice(0, 299) + "…" : raw;
    var evidence = {
      evidence_id: "ev-" + sentence.docId + "-" + sentence.page + "-" + raw.length,
      doc_id: sentence.docId,
      rel_path: sentence.name,
      filename: sentence.name,
      page: sentence.page,
      quote_raw: raw,
      quote_full: raw,
      quote_display: display,
      char_start: 0,
      char_end: raw.length,
      is_truncated: raw.length > 300,
      chunk_index: 0,
      section: sentence.section || "unknown",
      cue: cue || "",
      evidence_role: role,
      negated: extra && extra.negated ? true : null,
      whitespace_compressed: false,
      ocr_used: false
    };
    if (extra && extra.direction) { evidence.direction = extra.direction; }
    if (extra && extra.strength !== undefined) { evidence.strength = extra.strength; }
    return evidence;
  }
  function clusterSentences(candidates, minSize) {
    var groups = [];
    candidates.forEach(function (candidate) {
      var placed = false;
      for (var i = 0; i < groups.length; i += 1) {
        var rep = groups[i][0];
        if (jaccard(candidate.tokens, rep.tokens) >= 0.35
            || sharedCount(candidate.tokens, rep.tokens) >= 2) {
          groups[i].push(candidate);
          placed = true;
          break;
        }
      }
      if (!placed) { groups.push([candidate]); }
    });
    return groups.filter(function (group) { return group.length >= minSize; });
  }
  function cleanTitle(text, limit) {
    var value = String(text || "").replace(/\s+/g, " ").trim();
    return value.length > limit ? value.slice(0, limit) + "…" : value;
  }
  function gapScore(evidence, docsCount, totalDocs, bonus) {
    var evidenceNorm = Math.min(evidence.length, 3) / 3;
    var coverage = docsCount / Math.max(1, totalDocs);
    var cue = Math.min(1, (bonus || 0) + evidence.length / 3);
    return 0.5 * evidenceNorm + 0.3 * coverage + 0.2 * cue;
  }
  function finalize(gaps, type) {
    gaps.sort(function (a, b) {
      return (b.score - a.score)
        || a.title.localeCompare(b.title)
        || (a.evidence[0] && a.evidence[0].rel_path || "").localeCompare(
          b.evidence[0] && b.evidence[0].rel_path || "");
    });
    var kept = gaps.slice(0, MAX_PER_TYPE);
    kept.forEach(function (gap, index) {
      gap.gap_id = type + "-" + (index + 1);
      gap.truncated_count = Math.max(0, gaps.length - MAX_PER_TYPE);
    });
    return kept;
  }
  function buildG1(docs, sentences, used) {
    var candidates = [];
    sentences.forEach(function (sentence) {
      if (used.has(sentenceKey(sentence))) { return; }
      if (hasAny(sentence.text, BOILERPLATE)) { return; }
      var hits = findTerms(sentence.text, G1_CUES);
      if (!hits.length) { return; }
      var tokenList = tokens(sentence.text);
      if (!tokenList.length) { return; }
      candidates.push({
        sentence: sentence, tokens: new Set(tokenList),
        cue: hits[0].term, score: hits.length + (/本文|本研究|we |our /.test(sentence.text) ? 0.5 : 0)
      });
    });
    var groups = clusterSentences(candidates, 2);
    var gaps = [];
    groups.forEach(function (group) {
      var best = group.slice().sort(function (a, b) { return b.score - a.score; })[0];
      var evidence = [];
      var usedDocs = new Set();
      group.slice().sort(function (a, b) { return b.score - a.score; }).forEach(function (item) {
        if (evidence.length < 3 && !usedDocs.has(item.sentence.docId)) {
          evidence.push(makeEvidence(item.sentence, "author_statement", item.cue));
          usedDocs.add(item.sentence.docId);
        }
      });
      if (!evidence.length) { return; }
      var top = topTokens(group, 5);
      gaps.push({
        type: "G1",
        title: cleanTitle(best.sentence.text, 60),
        description: group.length + " 句文献线索提到：" + top.join("、") + "（证据见下）",
        evidence: evidence,
        doc_ids: Array.from(usedDocs),
        score: gapScore(evidence, usedDocs.size, docs.length, 0.2),
        caveat: "基于规则抽取，需核对原文",
        cue: best.cue,
        theme_tokens: top,
        context: ""
      });
    });
    return finalize(gaps, "G1");
  }
  function buildG3(docs, sentences, used) {
    var candidates = [];
    sentences.forEach(function (sentence) {
      if (used.has(sentenceKey(sentence))) { return; }
      if (hasAny(sentence.text, G3_FALSE)) { return; }
      var methods = findTerms(sentence.text, METHOD_TERMS);
      var limits = findTerms(sentence.text, LIMITATION_CUES);
      if (!methods.length || !limits.length) { return; }
      var ok = false;
      methods.forEach(function (method) {
        limits.forEach(function (limit) {
          var distance = Math.abs(method.index - limit.index);
          if (distance <= 20 || method.term.length > 4 && distance <= 40) { ok = true; }
        });
      });
      if (!ok) { return; }
      var tokenList = tokens(sentence.text);
      if (!tokenList.length) { return; }
      candidates.push({
        sentence: sentence, tokens: new Set(tokenList),
        cue: "方法/数据限制", score: 1
      });
    });
    var groups = clusterSentences(candidates, 2);
    var gaps = [];
    groups.forEach(function (group) {
      var evidence = [];
      var usedDocs = new Set();
      group.slice().sort(function (a, b) { return b.score - a.score; }).forEach(function (item) {
        if (evidence.length < 3 && !usedDocs.has(item.sentence.docId)) {
          evidence.push(makeEvidence(item.sentence, "method_limitation", item.cue));
          usedDocs.add(item.sentence.docId);
        }
      });
      if (!evidence.length) { return; }
      var top = topTokens(group, 5);
      gaps.push({
        type: "G3",
        title: cleanTitle("样本/数据限制：" + top.slice(0, 2).join("、"), 60),
        description: group.length + " 句文献线索提到：" + top.join("、") + "（证据见下）",
        evidence: evidence,
        doc_ids: Array.from(usedDocs),
        score: gapScore(evidence, usedDocs.size, docs.length, 0.2),
        caveat: "基于规则抽取，需核对原文",
        cue: "方法/数据限制",
        theme_tokens: top,
        context: ""
      });
    });
    return finalize(gaps, "G3");
  }
  function directionHits(text) {
    var hits = [];
    POSITIVE.forEach(function (term) {
      var re = new RegExp(escRe(term), "gi"); var m;
      while ((m = re.exec(text))) { hits.push({ term: term, index: m.index, direction: "positive" }); }
    });
    NEGATIVE.forEach(function (term) {
      var re = new RegExp(escRe(term), "gi"); var m;
      while ((m = re.exec(text))) { hits.push({ term: term, index: m.index, direction: "negative" }); }
    });
    hits.sort(function (a, b) { return a.index - b.index; });
    var signs = new Set(hits.map(function (h) { return h.direction; }));
    if (signs.size > 1) { return []; }
    var nullHits = findTerms(text, NULL_CUES);
    return hits.map(function (hit) {
      var prefix = text.slice(Math.max(0, hit.index - 8), hit.index);
      var negated = NEGATION.some(function (n) { return prefix.indexOf(n) >= 0; })
        || nullHits.some(function (n) { return Math.abs(n.index - hit.index) <= 12; });
      return {
        term: hit.term, index: hit.index, direction: negated ? "null" : hit.direction,
        negated: negated,
        strength: negated ? 0 : (/显著|significantly/i.test(hit.term + prefix) ? 2 : 1)
      };
    });
  }
  function outcomeAfter(text, index) {
    var tail = text.slice(index).slice(0, 14);
    var found = null;
    Object.keys(DIMENSIONS).forEach(function (label) {
      var synonyms = DIMENSIONS[label];
      synonyms.forEach(function (term) {
        var pos = tail.toLowerCase().indexOf(term.toLowerCase());
        if (pos >= 0 && (!found || pos < found.pos)) {
          found = { pos: pos, label: label };
        }
      });
    });
    return found ? found.label : null;
  }
  function buildG4(docs, sentences, used) {
    var candidates = [];
    sentences.forEach(function (sentence) {
      if (used.has(sentenceKey(sentence))) { return; }
      if (!/结论|本文发现|研究发现|研究表明|结果表明|we find|results show|suggest/i.test(sentence.text)) { return; }
      if (!/人工智能|AI|生成式|大语言模型|机器人|智能化|机器学习/i.test(sentence.text)) { return; }
      var hits = directionHits(sentence.text);
      hits.forEach(function (hit) {
        var outcome = outcomeAfter(sentence.text, hit.index + hit.term.length);
        if (!outcome) { return; }
        candidates.push({
          sentence: sentence, tokens: tokenSet(sentence.text),
          direction: hit.direction, strength: hit.strength, negated: hit.negated,
          outcome: outcome, cue: hit.term + " → " + hit.direction
        });
      });
    });
    var gaps = [];
    var seen = new Set();
    for (var i = 0; i < candidates.length; i += 1) {
      for (var j = i + 1; j < candidates.length; j += 1) {
        var a = candidates[i], b = candidates[j];
        if (a.sentence.docId === b.sentence.docId) { continue; }
        if (a.outcome !== b.outcome) { continue; }
        var dirs = new Set([a.direction, b.direction]);
        if (!((dirs.has("positive") && dirs.has("negative"))
            || (dirs.has("null") && (dirs.has("positive") || dirs.has("negative"))))) {
          continue;
        }
        var shared = 0;
        a.tokens.forEach(function (t) { if (b.tokens.has(t) && !GENERIC.has(t)) { shared += 1; } });
        if (shared < 1) { continue; }
        var key = a.sentence.docId + "|" + b.sentence.docId + "|" + a.outcome;
        if (seen.has(key)) { continue; }
        seen.add(key);
        gaps.push({
          type: "G4",
          title: "候选方向差异：" + a.outcome,
          description: "两篇文献对同一结果变量「" + a.outcome + "」方向不一致：A 为 "
            + a.direction + "（强度 " + a.strength + "），B 为 " + b.direction
            + "（强度 " + b.strength + "）；需核对样本、时期与度量差异。",
          evidence: [
            makeEvidence(a.sentence, "conclusion_direction", a.cue,
              { direction: a.direction, strength: a.strength, negated: a.negated }),
            makeEvidence(b.sentence, "conclusion_direction", b.cue,
              { direction: b.direction, strength: b.strength, negated: b.negated })
          ],
          doc_ids: [a.sentence.docId, b.sentence.docId],
          score: (Math.min(4, shared) + a.strength + b.strength) / 8,
          caveat: "候选，需人工核对；需核对样本/度量差异",
          cue: "方向相反 / 一正一零",
          theme: a.outcome,
          outcome: a.outcome,
          theme_tokens: [a.outcome],
          context: ""
        });
        if (gaps.length >= MAX_PER_TYPE) { break; }
      }
      if (gaps.length >= MAX_PER_TYPE) { break; }
    }
    return finalize(gaps, "G4");
  }
  function scopeText(doc) {
    var pages = doc.pages || [];
    return [doc.name, pages[0] || "", pages[1] || ""].join("\n").slice(0, 12000);
  }
  function buildG2(docs) {
    var themeDocs = {}, dimDocs = {}, cooccur = {};
    var docThemes = {}, docDims = {};
    docs.forEach(function (doc) {
      var scope = scopeText(doc);
      var themes = [], dims = [];
      Object.keys(THEMES).forEach(function (theme) {
        if (THEMES[theme].test(scope)) { themes.push(theme); }
      });
      Object.keys(DIMENSIONS).forEach(function (dim) {
        if (DIMENSIONS[dim].some(function (term) { return scope.toLowerCase().indexOf(term.toLowerCase()) >= 0; })) {
          dims.push(dim);
        }
      });
      docThemes[doc.id] = themes; docDims[doc.id] = dims;
      themes.forEach(function (theme) {
        themeDocs[theme] = (themeDocs[theme] || 0) + 1;
        dims.forEach(function (dim) {
          var key = theme + "||" + dim;
          cooccur[key] = (cooccur[key] || 0) + 1;
        });
      });
      dims.forEach(function (dim) { dimDocs[dim] = (dimDocs[dim] || 0) + 1; });
    });
    var candidates = [];
    Object.keys(themeDocs).forEach(function (theme) {
      Object.keys(dimDocs).forEach(function (dim) {
        if (theme === dim) { return; }
        var ft = themeDocs[theme], fd = dimDocs[dim];
        var co = cooccur[theme + "||" + dim] || 0;
        if (ft < 2 || fd < 2 || co !== 0) { return; }
        var weak = ft < 3 || fd < 3;
        candidates.push({
          theme: theme, dimension: dim, topicDocs: ft, dimensionDocs: fd,
          weak: weak, score: Math.min(ft, fd) * (weak ? 0.5 : 1)
        });
      });
    });
    candidates.sort(function (a, b) { return b.score - a.score || a.theme.localeCompare(b.theme); });
    var main = candidates.filter(function (c) { return !c.weak; });
    var selected = main.length ? main : candidates.slice(0, 2);
    var gaps = [];
    selected.slice(0, MAX_PER_TYPE).forEach(function (c) {
      var quotes = [];
      var seenDocs = new Set();
      docs.forEach(function (doc) {
        if (quotes.length >= 3 || !docThemes[doc.id].includes(c.theme)) { return; }
        if (seenDocs.has(doc.id)) { return; }
        var sentence = null;
        (doc.pages || []).forEach(function (page, idx) {
          if (sentence) { return; }
          var parts = normalizePage(page).split(/(?<=[。！？；])/);
          for (var i = 0; i < parts.length; i += 1) {
            if (THEMES[c.theme].test(parts[i])) {
              sentence = { docId: doc.id, name: doc.name, page: idx + 1, text: parts[i] };
              break;
            }
          }
        });
        if (sentence) {
          quotes.push(makeEvidence(sentence, "topic_presence", c.theme));
          seenDocs.add(doc.id);
        }
      });
      if (!quotes.length) { return; }
      var statement = "本批 " + docs.length + " 篇中，" + c.topicDocs + " 篇涉及主题 "
        + c.theme + "，" + c.dimensionDocs + " 篇涉及维度 " + c.dimension
        + "，0 篇同时涉及（按本工具词典与匹配规则）；这是候选空白，不代表学界未研究。";
      gaps.push({
        type: "G2",
        title: c.theme + " × " + c.dimension + "：本批文献中的覆盖空白",
        description: (c.weak ? "弱候选（低频回退）。" : "") + statement,
        evidence: quotes,
        representative_quotes: quotes,
        coverage_stats: {
          topic: c.theme, dimension: c.dimension,
          topic_docs: c.topicDocs, dimension_docs: c.dimensionDocs,
          cooccur_docs: 0, scope: "标题+前两页", dictionary_version: "js-dimensions v0.1",
          weak: c.weak
        },
        coverage_statement: statement,
        coverage_declaration: "本批未覆盖 ≠ 学界未研究。",
        doc_ids: quotes.map(function (q) { return q.doc_id; }),
        score: c.score,
        caveat: "候选，需人工核对" + (c.weak ? "（弱候选，低频回退）" : ""),
        cue: c.theme, theme: c.theme, dimension: c.dimension,
        theme_tokens: [c.theme], context: ""
      });
    });
    return finalize(gaps, "G2");
  }
  function buildTopics(gapsByType) {
    var topics = [];
    var templates = {
      G1: function (g) { return "「" + (g.theme_tokens || []).slice(0, 2).join("与") + "」的后续研究：本批文献证据下的机制检验"; },
      G2: function (g) { return "本批文献未覆盖的「" + g.theme + " × " + g.dimension + "」：探索性研究"; },
      G3: function (g) { return "改进样本/数据限制：" + (g.theme_tokens || []).slice(0, 2).join("、") + "的再检验"; },
      G4: function (g) { return "候选方向差异：" + (g.outcome || g.theme || "结果变量") + "的再检验"; }
    };
    ["G1", "G2", "G3", "G4"].forEach(function (type) {
      (gapsByType[type] || []).slice(0, TOPICS_PER_TYPE).forEach(function (gap) {
        if (topics.length >= MAX_TOPICS) { return; }
        var title = templates[type](gap);
        topics.push({
          topic_id: "T-" + String(topics.length + 1).padStart(2, "0"),
          title: title,
          gap_id: gap.gap_id,
          evidence_ids: gap.evidence.map(function (e) { return e.evidence_id; }),
          evidence: gap.evidence,
          rationale: type === "G2"
            ? "本批文献中没有同一篇同时覆盖「" + gap.theme + "」与「" + gap.dimension + "」" + "（按本工具词典与匹配规则）。建议做对照研究检验稳健性；不代表学界未研究。"
            : "基于本批文献的规则抽取结果，建议先核对证据原文，再围绕该缺口设计可检验的研究。",
          caveat: "候选题目，需结合导师意见与文献精读；工具不对选题价值作保证。"
        });
      });
    });
    return topics;
  }

  async function analyze(docs, onProgress) {
    var progress = onProgress || function () {};
    var started = Date.now();
    var sentences = [];
    progress("抽取证据", 20);
    docs.forEach(function (doc, index) {
      (doc.pages || []).forEach(function (page, pageIndex) {
        var text = normalizePage(page);
        var parts = text.split(/(?<=[。！？；])|(?<=[.!?;])\s+/);
        parts.forEach(function (part) {
          var value = part.trim();
          if (value.length < 12 || value.length > 500) { return; }
          sentences.push({ docId: doc.id, name: doc.name, page: pageIndex + 1, text: value, section: "unknown" });
        });
      });
      if (index % 3 === 0) { progress("抽取证据", 20 + Math.round(index / Math.max(1, docs.length) * 35)); }
    });
    var used = new Set();
    progress("识别缺口", 60);
    var g3 = buildG3(docs, sentences, used);
    // G3 的所有候选句不再进入 G1/G4
    sentences.forEach(function (sentence) {
      if (hasAny(sentence.text, G3_FALSE)) { return; }
      var methods = findTerms(sentence.text, METHOD_TERMS);
      var limits = findTerms(sentence.text, LIMITATION_CUES);
      if (methods.length && limits.length) {
        var adjacent = false;
        methods.forEach(function (m) {
          limits.forEach(function (l) {
            if (Math.abs(m.index - l.index) <= 20 || (m.term.length > 4 && Math.abs(m.index - l.index) <= 40)) { adjacent = true; }
          });
        });
        if (adjacent) { used.add(sentenceKey(sentence)); }
      }
    });
    var g1 = buildG1(docs, sentences, used);
    g1.forEach(function (gap) {
      (gap.evidence || []).forEach(function (ev) {
        used.add(ev.doc_id + "|" + ev.page + "|" + ev.quote_raw);
      });
    });
    var g4 = buildG4(docs, sentences, used);
    progress("覆盖统计", 80);
    var g2 = buildG2(docs);
    var gapsByType = { G1: g1, G2: g2, G3: g3, G4: g4 };
    var topics = buildTopics(gapsByType);
    progress("生成题目", 95);
    return {
      gaps_by_type: gapsByType,
      topics: topics,
      warnings: [],
      elapsed_ms: Date.now() - started
    };
  }

  window.GapEngine = { analyze: analyze };
})();
