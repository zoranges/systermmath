"use strict";

import { buildPaperArchive, buildTopicMatrix } from "./library.js";
import { completeQuestion, fishCount, onAttemptChange, onProgressChange, readAttempts, writeAttempt } from "./progress.js";

const PAGE_SIZE = 20;
const CHOICE_LETTERS = ["A", "B", "C", "D"];
const AUTO_SUBMIT_SECONDS = 3;
const BASE_TITLE = document.title;
const kinds = {
  choice: "选择题",
  fill: "填空题",
  written: "解答题",
};

const byId = (id) => document.getElementById(id);
const ui = {
  matrixMode: byId("matrix-mode"),
  browseMode: byId("browse-mode"),
  practiceMode: byId("practice-mode"),
  overview: byId("topic-overview"),
  matrix: byId("topic-matrix"),
  questionBrowser: byId("question-browser"),
  paperArchive: byId("paper-archive"),
  paperYears: byId("paper-years"),
  practiceReader: byId("practice-reader"),
  practiceLayout: byId("practice-layout"),
  practiceRail: byId("practice-rail"),
  practiceProgress: byId("practice-progress"),
  paperReader: byId("paper-reader"),
  editionYear: byId("edition-year"),
  editionData: byId("edition-data"),
  yearRange: byId("year-range"),
  bankTotal: byId("bank-total"),
  syllabus: byId("syllabus"),
  syllabusToggle: byId("syllabus-toggle"),
  scopeNav: byId("scope-nav"),
  resultsTitle: byId("results-title"),
  resultCount: byId("result-count"),
  syllabusNote: byId("syllabus-note"),
  syllabusSummary: byId("syllabus-summary"),
  syllabusPages: byId("syllabus-pages"),
  filters: byId("filters"),
  search: byId("search"),
  year: byId("year"),
  kind: byId("kind"),
  clearFilters: byId("clear-filters"),
  mainStatus: byId("main-status"),
  list: byId("question-list"),
  pagination: byId("pagination"),
  copyStatus: byId("copy-status"),
};

const topics = new Map();
const subjects = new Map();
const scopeLinks = new Map();
const subjectMenus = new Map();
const openQuestions = new Set();
const previews = new Map();
const pending = new Map();
const datasets = new Map();
const byQuestion = new Map();
const buckets = new Map();
const choiceCounts = new Map();
let versions = {};
let searchReady = false;
let practiceObserver;
let fitObserver;
let attempts = readAttempts();
const activeQuizzes = new Map();
let questions = [];
let years = [];
let state;

function element(tag, className, value) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (value !== undefined) node.textContent = value;
  return node;
}

function shrinkMath(host) {
  const displays = host.matches(".katex-display")
    ? [host]
    : [...host.querySelectorAll(".katex-display")];
  const inlines = host.matches(".katex")
    ? [host]
    : [...host.querySelectorAll(".katex")].filter(node => !node.closest(".katex-display"));
  const nodes = [...displays, ...inlines];
  if (!nodes.length) return;
  for (const node of nodes) node.style.removeProperty("font-size");
  let scale = 1;
  let guard = 0;
  while (host.scrollWidth > host.clientWidth + 1 && scale > 0.58 && guard < 10) {
    scale -= 0.05;
    for (const node of nodes) node.style.fontSize = `${scale}em`;
    guard += 1;
  }
}

function fitMath(root) {
  if (!root?.querySelectorAll) return;
  const hosts = root.querySelectorAll(
    ".katex-display, .quiz-stem, .quiz-option-content, .solution-equation, .quiz-explanation, .question-detail :is(.question-body, p, li, td), .paper-sheet :is(.paper-question-body, p, li)",
  );
  for (const host of hosts) {
    shrinkMath(host);
  }
}

function normalize(value) {
  return String(value ?? "").normalize("NFKC").toLowerCase().replace(/[‐‑–—−]/gu, "-").trim();
}

function saveAttempt(id, attempt) {
  const earned = attempt ? completeQuestion(id) : false;
  if (attempt) attempts.set(id, attempt);
  else attempts.delete(id);
  writeAttempt(id, attempt);
  updatePracticeProgress();
  return earned;
}

function updateOceanProgress(count) {
  const value = byId("fish-count");
  value.textContent = String(count);
  value.closest("a").setAttribute("aria-label", `返回数海漫游，查看 ${count} 条鱼`);
}
updateOceanProgress(fishCount());
onProgressChange(updateOceanProgress);
onAttemptChange(latest => {
  const previous = attempts;
  attempts = latest;
  if (state?.mode !== "practice" || ui.practiceLayout.hidden) return;
  for (const [id, apply] of activeQuizzes) {
    if (previous.get(id)?.option !== attempts.get(id)?.option) apply();
  }
  updatePracticeProgress();
});

function makeUrl(filters, questionId) {
  const url = new URL(location.pathname, location.origin);
  if (filters.mode && filters.mode !== "matrix") url.searchParams.set("mode", filters.mode);
  for (const key of ["scope", "q", "year", "kind"]) {
    if (filters[key]) url.searchParams.set(key, filters[key]);
  }
  if (filters.page > 1) url.searchParams.set("page", filters.page);
  if (questionId) url.hash = 'q-' + questionId;
  return url;
}

function readUrl() {
  const params = new URLSearchParams(location.search);
  const scope = params.get("scope") || "";
  const year = Number(params.get("year"));
  const kind = params.get("kind");
  const page = Number(params.get("page"));
  const target = /^#q-(\d{4}-\d+)$/u.exec(location.hash)?.[1];
  const requestedMode = params.get("mode");
  const hasBrowseContext = target || ["scope", "q", "year", "kind", "page"].some(key => params.has(key));
  let mode = hasBrowseContext ? "browse" : "matrix";
  if (requestedMode === "practice" || requestedMode === "browse") mode = requestedMode;
  else if (requestedMode === "paper" && years.includes(year)) mode = "paper";
  else if (requestedMode === "matrix" && !target) mode = "matrix";
  state = {
    mode,
    scope: topics.has(scope) || subjects.has(scope) ? scope : "",
    q: params.get("q") || "",
    year: years.includes(year) ? year : "",
    kind: mode === "browse" && Object.hasOwn(kinds, kind) ? kind : "",
    page: Number.isSafeInteger(page) && page > 0 ? page : 1,
  };
  render(target, Boolean(target));
}

function updateState(changes, { replace = false, focus = false, target } = {}) {
  state = { ...state, page: 1, ...changes };
  const questionId = target;
  if (replace) history.replaceState(null, "", makeUrl(state, questionId));
  else history.pushState(null, "", makeUrl(state, questionId));
  render(questionId, Boolean(target));
  if (focus) {
    const heading = state.mode === "matrix"
      ? byId("topic-overview-title")
      : state.mode === "paper" ? byId("paper-reader-title") : ui.resultsTitle;
    heading?.focus();
  }
}

function linkToBrowse(filters) {
  const destination = { mode: "browse", scope: "", q: "", year: "", kind: "", ...filters };
  const link = element("a");
  link.href = makeUrl(destination);
  link.addEventListener("click", (event) => {
    if (event.button !== 0 || event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) return;
    event.preventDefault();
    updateState(destination, { focus: true });
  });
  return link;
}
function scopeLink(scope, label) {
  const link = element("a", "scope-link");
  link.append(element("span", "", label), element("span", "scope-count"));
  link.addEventListener("click", (event) => {
    if (event.button !== 0 || event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) return;
    event.preventDefault();
    if (scope && subjectMenus.has(scope)) setSubjectMenu(scope, true);
    setMobileMenu(false);
    updateState({ scope }, { focus: true });
  });
  scopeLinks.set(scope, link);
  return link;
}

function chevron() {
  const icon = element("span", "chevron");
  icon.setAttribute("aria-hidden", "true");
  return icon;
}

function setSubjectMenu(subjectId, expanded) {
  const { toggle, list, label } = subjectMenus.get(subjectId);
  toggle.setAttribute("aria-expanded", String(expanded));
  toggle.setAttribute("aria-label", (expanded ? "收起" : "展开") + label + "考点");
  list.hidden = !expanded;
}

function setMobileMenu(open) {
  ui.syllabus.classList.toggle("menu-open", open);
  ui.syllabusToggle.setAttribute("aria-expanded", String(open));
}

function buildScopeNav() {
  const nav = element("ul", "scope-nav-list");
  const all = element("li", "scope-total");
  all.append(scopeLink("", "全部真题"));
  nav.append(all);

  for (const subject of subjects.values()) {
    const item = element("li");
    const row = element("div", "subject-row");
    const toggle = element("button", "scope-toggle");
    const list = element("ul", "topic-list");
    list.id = "scope-topics-" + subject.id;
    toggle.type = "button";
    toggle.setAttribute("aria-controls", list.id);
    toggle.append(chevron());
    toggle.addEventListener("click", () => {
      setSubjectMenu(subject.id, toggle.getAttribute("aria-expanded") !== "true");
    });

    subjectMenus.set(subject.id, { toggle, list, label: subject.label });
    setSubjectMenu(subject.id, false);
    row.append(scopeLink(subject.id, subject.label), toggle);

    for (const topic of subject.topics) {
      const topicItem = element("li");
      topicItem.append(scopeLink(topic.id, topic.label));
      list.append(topicItem);
    }

    item.append(row, list);
    nav.append(item);
  }

  ui.scopeNav.replaceChildren(nav);
  if (matchMedia("(min-width: 60rem)").matches && !new URLSearchParams(location.search).has("scope")) {
    setSubjectMenu(subjects.keys().next().value, true);
  }
}

function updateScope() {
  const topic = topics.get(state.scope);
  const subject = subjects.get(state.scope);
  const practice = state.mode === "practice";
  const allLabel = practice ? "全部选择题" : "全部真题";
  scopeLinks.get("").firstElementChild.textContent = allLabel;
  for (const [scope, link] of scopeLinks) {
    link.href = makeUrl({ ...state, scope, page: 1 });
    const count = practice ? choiceCounts.get(scope) : buckets.get(scope)?.length;
    link.lastElementChild.textContent = count ?? 0;
    if (state.scope === scope) link.setAttribute("aria-current", "page");
    else link.removeAttribute("aria-current");
  }

  if (topic) setSubjectMenu(topic.subject, true);
  if (subject) setSubjectMenu(subject.id, true);
  const yearLabel = state.year ? state.year + (practice ? " 年选择题" : " 年真题") : allLabel;
  ui.resultsTitle.textContent = topic?.label ?? subject?.label ?? yearLabel;

  const note = topic?.summary || "";
  const pages = topic?.pages?.printed;
  const pageRange = Array.isArray(pages) && pages.length
    ? pages[0] + (pages[1] && pages[1] !== pages[0] ? "–" + pages[1] : "")
    : "";

  ui.syllabusNote.hidden = !note;
  if (ui.syllabusSummary.textContent !== note) ui.syllabusNote.open = false;
  ui.syllabusSummary.textContent = note;
  const pdfPage = topic?.pages?.pdf?.[0];
  ui.syllabusPages.hash = pdfPage ? "page=" + pdfPage : "";
  ui.syllabusPages.textContent = pageRange ? "阅读大纲排印版第 " + pageRange + " 页" : "";
  ui.syllabusPages.parentElement.hidden = !pageRange;
}

function indexQuestions() {
  byQuestion.clear();
  buckets.clear();
  choiceCounts.clear();
  for (const question of questions) {
    byQuestion.set(question.id, question);
    for (const key of ["", question.subject, question.topic, question.year, question.kind]) {
      if (!buckets.has(key)) buckets.set(key, []);
      buckets.get(key).push(question);
      if (question.kind === "choice") choiceCounts.set(key, (choiceCounts.get(key) ?? 0) + 1);
    }
  }
}

async function prepareSearch() {
  const catalog = await requestData("catalog.json");
  if (searchReady) return;
  const textById = new Map(catalog.questions.map(item => [item.id, item.text]));
  for (const question of questions) {
    const text = textById.get(question.id);
    if (typeof text !== "string") throw new Error("Missing search text for " + question.id);
    const related = question.related.map(id => topics.get(id)?.label);
    question.searchText = normalize([
      question.id, question.year + "年", "第" + question.number + "题", question.label,
      text, kinds[question.kind], topics.get(question.topic)?.label, subjects.get(question.subject)?.label, ...related,
    ].join(" "));
  }
  searchReady = true;
}

function parseQuery(value) {
  const query = normalize(value);
  if (!query) return {};
  const sourceLocator = /^(\d{4})\s*年?\s*\((\d{1,2})\)$/u.exec(query);
  if (sourceLocator) {
    return { year: Number(sourceLocator[1]), label: "(" + Number(sourceLocator[2]) + ")" };
  }
  const locator = /^(\d{4})\s*(?:年|[-/#:]|\s)\s*第?\s*\(?(\d{1,2})\)?\s*题?$/u.exec(query);
  if (locator) return { year: Number(locator[1]), number: Number(locator[2]) };
  const number = /^第\s*(\d{1,2})\s*题$/u.exec(query);
  if (number) return { number: Number(number[1]) };
  return { terms: query.split(/\s+/u) };
}

function matchingQuestions(query = parseQuery(state.q)) {
  const kind = state.mode === "practice" ? "choice" : state.kind;
  let candidates = questions;
  for (const key of [state.year, query.year, state.scope, kind]) {
    if (!key) continue;
    const bucket = buckets.get(key) ?? [];
    if (bucket.length < candidates.length) candidates = bucket;
  }
  return candidates.filter((question) => (
    (!kind || question.kind === kind) &&
    (!state.scope || question.topic === state.scope || question.subject === state.scope) &&
    (!state.year || question.year === state.year) &&
    (query.year === undefined || question.year === query.year) &&
    (query.number === undefined || question.number === query.number) &&
    (!query.label || normalize(question.label) === query.label) &&
    (!query.terms || query.terms.every(term => question.searchText.includes(term)))
  ));
}

function updatePracticeProgress(matched = matchingQuestions()) {
  ui.practiceProgress.hidden = state.mode !== "practice";
  const meter = byId("answer-meter");
  meter.hidden = ui.practiceProgress.hidden || !matched.length;
  if (ui.practiceProgress.hidden) return;
  let answered = 0;
  let correct = 0;
  for (const question of matched) {
    const attempt = attempts.get(question.id);
    if (attempt) answered += 1;
    if (attempt?.correct) correct += 1;
  }
  meter.max = Math.max(1, matched.length);
  meter.value = answered;
  ui.practiceProgress.textContent = `已作答 ${answered} / ${matched.length} · 答对 ${correct}`;
  renderPracticeRail(matched);
}

function renderPracticeRail(matched) {
  const rail = ui.practiceRail;
  if (!rail || state.mode !== "practice") return;

  const scrollTop = rail.scrollTop;
  const fragment = document.createDocumentFragment();
  fragment.append(element("h3", "rail-title", "答题卡"));
  let grid;
  matched.forEach((question, index) => {
    if (question.year !== matched[index - 1]?.year) {
      grid = element("div", "practice-heat");
      fragment.append(element("h4", "rail-year", question.year + " 年"), grid);
    }
    const attempt = attempts.get(question.id);
    const cell = element("button", "practice-heat-cell", String(index + 1));
    cell.type = "button";
    cell.dataset.state = attempt ? (attempt.correct ? "correct" : "wrong") : "empty";
    const source = `${index + 1} · ${question.year} 年 · 第 ${question.number} 题`;
    const status = attempt ? (attempt.correct ? "已答对" : "已答错") : "未作答";
    cell.title = `${source} · ${status}`;
    cell.setAttribute("aria-label", cell.title);
    cell.addEventListener("click", () => {
      const card = byId("q-" + question.id);
      if (!card) return;
      card.scrollIntoView({ behavior: "smooth", block: "start" });
      card.querySelector(".practice-card-label")?.focus({ preventScroll: true });
    });
    grid.append(cell);
  });

  rail.replaceChildren(fragment);
  rail.scrollTop = scrollTop;
}

function updateMode() {
  const matrix = state.mode === "matrix";
  const practice = state.mode === "practice";
  const paper = state.mode === "paper";
  document.body.classList.toggle("matrix-mode", matrix);
  document.body.classList.toggle("practice-mode", practice);
  document.body.classList.toggle("paper-mode", paper);
  document.title = paper ? `${state.year || years[0]} 年数学一原卷 · 数海漫游` : BASE_TITLE;
  ui.overview.hidden = !matrix;
  ui.paperReader.hidden = !paper;
  ui.questionBrowser.hidden = matrix || paper;
  ui.syllabus.hidden = matrix || paper;
  ui.filters.hidden = matrix || paper;
  ui.kind.disabled = practice;
  const study = new URL("./study.html", location.href);
  if (state.year) study.searchParams.set("year", state.year);
  else if (topics.has(state.scope)) study.searchParams.set("topic", state.scope);
  byId("study-mode").href = study;
  ui.matrixMode.href = makeUrl({ mode: "matrix" });
  ui.browseMode.href = makeUrl(paper ? { mode: "browse" } : { ...state, mode: "browse", page: 1 });
  ui.practiceMode.href = makeUrl({ ...state, mode: "practice", kind: "", page: 1 });
  for (const [mode, link] of [["matrix", ui.matrixMode], ["browse", ui.browseMode], ["practice", ui.practiceMode]]) {
    if ((state.mode === "paper" ? "browse" : state.mode) === mode) link.setAttribute("aria-current", "page");
    else link.removeAttribute("aria-current");
  }
}

function clearFilters() {
  updateState({ q: "", year: "", kind: "" });
  ui.search.focus();
}

function setStatus(message, actionLabel, action) {
  ui.mainStatus.hidden = !message;
  ui.mainStatus.replaceChildren(element("p", "", message));
  if (action) {
    const button = element("button", "text-button", actionLabel);
    button.type = "button";
    button.addEventListener("click", action);
    ui.mainStatus.append(button);
  }
}

function render(target, focusQuestion) {
  activeQuizzes.clear();
  practiceObserver?.disconnect();
  fitObserver?.disconnect();
  if (state.mode === "matrix") {
    updateMode();
    return;
  }
  if (state.mode === "paper") {
    updateMode();
    renderPaper();
    return;
  }
  const query = parseQuery(state.q);
  if (query.terms && !searchReady) {
    const requested = state;
    updateMode();
    updateScope();
    ui.search.value = state.q;
    ui.year.value = state.year;
    ui.kind.value = state.kind;
    ui.clearFilters.hidden = false;
    ui.list.hidden = ui.practiceLayout.hidden = ui.paperArchive.hidden = ui.pagination.hidden = true;
    ui.resultCount.textContent = "";
    ui.practiceProgress.hidden = true;
    byId("answer-meter").hidden = true;
    setStatus("正在加载搜索数据…");
    prepareSearch().then(() => {
      if (state === requested) render(target, focusQuestion);
    }, () => {
      if (state === requested) setStatus("搜索数据加载失败。", "重试", () => render(target, focusQuestion));
    });
    return;
  }
  let matched = matchingQuestions(query);

  if (target) {
    const found = byQuestion.get(target);
    if (found) {
      if (!matched.includes(found)) {
        const mode = found.kind === "choice" ? state.mode : "browse";
        state = { mode, scope: found.topic, q: "", year: "", kind: "", page: 1 };
        matched = matchingQuestions();
      }
      if (state.mode === "browse") {
        state.page = Math.floor(matched.indexOf(found) / PAGE_SIZE) + 1;
        openQuestions.add(found.id);
      }
    } else {
      target = undefined;
    }
  }

  const pageCount = Math.max(1, Math.ceil(matched.length / PAGE_SIZE));
  state.page = Math.min(pageCount, state.page);
  updateMode();
  updateScope();
  updatePracticeProgress(matched);
  if (ui.search.value !== state.q) ui.search.value = state.q;
  ui.year.value = state.year;
  ui.kind.value = state.kind;
  const filtered = Boolean(state.q || state.year || state.kind);
  ui.clearFilters.hidden = !filtered;
  ui.resultCount.textContent = "共 " + matched.length + " 题";

  const practice = state.mode === "practice";
  // The default year-archive view is an index: it lists every year instead of
  // dumping all questions, and only expands into a list once a year, topic,
  // search term or page is chosen.
  const archiveView = !practice && !filtered && !state.scope && !target && state.page === 1;
  ui.paperArchive.hidden = practice || !archiveView;
  ui.list.hidden = practice || archiveView || matched.length === 0;
  ui.practiceReader.hidden = !practice || matched.length === 0;
  ui.practiceLayout.hidden = !practice || matched.length === 0;
  if (practice) {
    ui.list.replaceChildren();
    renderPagination(1);
    renderPractice(matched, target, focusQuestion);
  } else {
    ui.practiceReader.replaceChildren();
    const start = (state.page - 1) * PAGE_SIZE;
    const page = archiveView ? [] : matched.slice(start, start + PAGE_SIZE);
    ui.list.replaceChildren(...page.map(questionRow));
    renderPagination(archiveView ? 0 : pageCount);
  }

  if (matched.length) setStatus("");
  else if (filtered) setStatus("没有符合当前条件的真题。", "清除筛选", clearFilters);
  else {
    const kind = practice ? "选择题" : "真题";
    setStatus(`这个考点下暂无${kind}。`, `查看全部${kind}`, () => updateState({ scope: "" }, { focus: true }));
  }

  if (!practice && target && focusQuestion) {
    requestAnimationFrame(() => {
      const row = byId("q-" + target);
      row?.scrollIntoView({ block: "start" });
      row?.querySelector("summary")?.focus({ preventScroll: true });
    });
  }
}

function renderPractice(matched, target, focusQuestion) {
  ui.practiceReader.replaceChildren();
  if (!matched.length) return;

  const list = element("div", "practice-scroll");
  const cards = [];
  for (const [position, question] of matched.entries()) {
    const card = element("article", "practice-card");
    card.id = "q-" + question.id;
    const head = element("header", "practice-card-head");
    const ordinal = element("span", "practice-card-index", String(position + 1).padStart(2, "0"));
    ordinal.setAttribute("aria-hidden", "true");
    const label = element("h4", "practice-card-label", `${question.year} 年 · 第 ${question.number} 题`);
    label.tabIndex = -1;
    head.append(ordinal, label, element("span", "practice-card-topic", topics.get(question.topic)?.label ?? ""));
    const body = element("div", "practice-card-body");
    body.append(element("p", "practice-loading", "正在加载题目…"));
    card.append(head, body);
    list.append(card);
    cards.push({ question, card, body });
  }
  ui.practiceReader.setAttribute("aria-label", "选择题练习");
  ui.practiceReader.append(list);

  fitObserver = "IntersectionObserver" in window
    ? new IntersectionObserver((entries) => {
        for (const entry of entries) {
          if (entry.isIntersecting) fitMath(entry.target);
        }
      })
    : null;
  if (fitObserver) for (const item of cards) fitObserver.observe(item.card);

  const fill = (item) => {
    if (item.body.dataset.state) return;
    item.body.dataset.state = "loading";
    loadYearEntry("practice", item.question).then((choice) => {
      if (!item.body.isConnected || ui.practiceLayout.hidden || ui.questionBrowser.hidden) return;
      const quiz = questionQuiz(item.question, choice);
      item.body.replaceChildren(quiz);
      requestAnimationFrame(() => fitMath(quiz));
    }, () => {
      if (!item.body.isConnected || ui.practiceLayout.hidden || ui.questionBrowser.hidden) return;
      delete item.body.dataset.state;
      const message = element("p", "practice-loading", "题目加载失败。");
      const retry = element("button", "text-button", "重试");
      retry.type = "button";
      retry.addEventListener("click", () => {
        message.replaceWith(element("p", "practice-loading", "正在加载题目…"));
        fill(item);
      });
      message.append(" ", retry);
      item.body.replaceChildren(message);
    });
  };

  if ("IntersectionObserver" in window) {
    practiceObserver = new IntersectionObserver((entries, observer) => {
      for (const entry of entries) {
        if (!entry.isIntersecting) continue;
        const item = cards[Number(entry.target.dataset.index)];
        if (!item) continue;
        observer.unobserve(entry.target);
        fill(item);
      }
    }, { rootMargin: "800px 0px" });
    for (const [index, item] of cards.entries()) {
      item.card.dataset.index = index;
      practiceObserver.observe(item.card);
    }
    // Render the first screenful eagerly so the page never waits on scrolling.
    for (const item of cards.slice(0, 6)) {
      practiceObserver.unobserve(item.card);
      fill(item);
    }
  } else {
    for (const item of cards) fill(item);
  }

  const focused = target ? cards.find(item => item.question.id === target) : undefined;
  if (focused) {
    fill(focused);
    requestAnimationFrame(() => {
      if (!focused.card.isConnected) return;
      focused.card.scrollIntoView({ block: "start" });
      focused.card.querySelector(".practice-card-label")?.focus({ preventScroll: true });
    });
  } else if (focusQuestion) {
    requestAnimationFrame(() => ui.resultsTitle.focus({ preventScroll: true }));
  }
}

// Share in-flight requests. Keep only a few recently used years of rendered math.
async function requestData(path) {
  if (datasets.has(path)) {
    const value = datasets.get(path);
    datasets.delete(path);
    datasets.set(path, value);
    return value;
  }
  if (pending.has(path)) return pending.get(path);
  const version = versions[path];
  const url = "./" + path + (version ? "?v=" + version : "");
  const request = fetch(url).then(response => {
    if (!response.ok) throw new Error("HTTP " + response.status);
    return response.json();
  }).then(data => {
    if (path !== "catalog.json") {
      datasets.set(path, data);
      if (datasets.size > 8) datasets.delete(datasets.keys().next().value);
    }
    return data;
  }).finally(() => pending.delete(path));
  pending.set(path, request);
  return request;
}

async function loadYearEntry(dataset, question) {
  const path = dataset + "/" + question.year + ".json";
  const paper = await requestData(path);
  const entry = paper?.[question.id];
  if (!entry) {
    datasets.delete(path);
    throw new Error("Missing question " + question.id);
  }
  return entry;
}

function loadPaper(year) {
  return requestData("papers/" + year + ".json");
}

function paperOptions(options, stem) {
  const list = element("div", "paper-options");
  options.forEach((option, index) => {
    const row = element("div", "paper-option");
    row.append(element("span", "paper-option-label", CHOICE_LETTERS[index] + "."));
    const content = element("div", "paper-option-body");
    content.innerHTML = option;
    // Markdown parsed standalone numbers such as "3." as empty lists.
    const number = content.querySelector("ol:has(> li:only-child:empty)");
    if (number) number.replaceWith(String(number.start));
    row.append(content);
    list.append(row);
  });
  const diagrams = list.querySelectorAll("img");
  if (diagrams.length === 1 && list.lastElementChild.contains(diagrams[0])) {
    stem.append(diagrams[0]);
  }
  return list;
}

function layoutPaper(sheet) {
  if (!sheet?.clientWidth) return;
  const formulas = sheet.querySelectorAll(".katex");
  for (const formula of formulas) formula.style.removeProperty("font-size");

  // Measure the typeset choices together so every row uses the same columns.
  const groups = [...sheet.querySelectorAll(".paper-options")];
  sheet.classList.add("measuring");
  const columns = groups.map(group => {
    const widest = Math.max(...Array.from(group.children, option => option.offsetWidth)) + 2;
    const gap = parseFloat(getComputedStyle(group).columnGap);
    return [4, 2, 1].find(n => n * widest + (n - 1) * gap <= group.clientWidth) ?? 1;
  });
  sheet.classList.remove("measuring");
  groups.forEach((group, i) => group.style.setProperty("--columns", columns[i]));

  const sizes = [];
  for (const formula of formulas) {
    const container = formula.closest(".katex-display, p, li, .paper-option-body, .paper-question-body");
    const width = Math.max(formula.scrollWidth, formula.getBoundingClientRect().width);
    if (container.clientWidth && width > container.clientWidth + 1) {
      sizes.push([formula, parseFloat(getComputedStyle(formula).fontSize) * (container.clientWidth - 2) / width]);
    }
  }
  for (const [formula, size] of sizes) formula.style.fontSize = Math.max(10, size) + "px";
}

function paperSheet(year, sections, source) {
  const sheet = element("article", "paper-sheet");
  sheet.setAttribute("aria-label", year + " 年数学一原卷");

  const masthead = element("header", "paper-masthead");
  masthead.append(element("p", "paper-kicker", year + " 年全国硕士研究生招生考试"));
  const title = element("h2", "paper-title", "数学一");
  title.id = "paper-reader-title";
  title.tabIndex = -1;
  masthead.append(title);
  sheet.append(masthead, element("div", "paper-rule"));

  let total = 0;
  for (const section of sections) {
    const block = element("section", "paper-section");
    const sectionHeading = element("h3", "paper-section-heading");
    if (section.label) sectionHeading.append(element("span", "paper-section-label", section.label + "、"));
    sectionHeading.append(element("span", "paper-section-title", section.title));
    const score = section.questions[0]?.score;
    const uniformScore = score && section.questions.every(question => question.score === score);
    if (section.note || uniformScore) {
      let note = (section.note || "").replaceAll(",", "，").replaceAll(".", "。");
      if (uniformScore) note = [note, "每小题 " + score + " 分"].filter(Boolean).join("，");
      sectionHeading.append(element("span", "paper-section-note", note));
    }
    // Old papers without a section heading number each question itself (三、四、…),
    // so the synthesized group title stays available to screen readers only.
    if (!section.label) sectionHeading.classList.add("visually-hidden");
    block.append(sectionHeading);

    const list = element("ol", "paper-question-list");
    for (const question of section.questions) {
      total += 1;
      const item = element("li", "paper-question");
      item.id = "pq-" + question.id;
      const label = question.label.match(/[0-9]+/u)?.[0];
      item.append(element("span", "paper-question-label", label ? label + "." : question.label));
      const body = element("div", "paper-question-body");
      body.innerHTML = question.stem ?? question.html ?? "";
      item.append(body);
      if (question.options?.length) item.append(paperOptions(question.options, body));
      if (question.score && !uniformScore) {
        const points = element("span", "paper-question-note", "（本题满分 " + question.score + " 分）");
        const first = body.firstElementChild;
        if (first?.matches("p")) first.prepend(points);
        else body.prepend(points);
      }
      list.append(item);
    }
    block.append(list);
    sheet.append(block);
  }

  masthead.append(element("p", "paper-meta", "全卷共 " + total + " 题"));
  const footer = element("footer", "paper-colophon", year + " 年数学一 · 试卷终");
  if (source) {
    const attribution = element("a", "", "TsekaLuk 真题转录来源");
    attribution.href = source;
    const license = element("a", "", "CC BY-NC-SA 4.0");
    license.href = "https://creativecommons.org/licenses/by-nc-sa/4.0/";
    const credits = element("div", "paper-credits");
    credits.append(attribution, " · ", license);
    footer.append(credits);
  }
  sheet.append(footer);
  return sheet;
}

function renderPaper() {
  const year = state.year || years[0];
  const index = years.indexOf(year);
  const older = index >= 0 && index + 1 < years.length ? years[index + 1] : undefined;
  const newer = index > 0 ? years[index - 1] : undefined;

  const back = element("a", "paper-back", "返回真题列表");
  back.href = makeUrl({ mode: "browse", year });
  const switchTo = (value, label, className = "page-button") => {
    const link = element("a", className, label);
    link.href = makeUrl({ mode: "paper", year: value });
    link.addEventListener("click", (event) => {
      if (event.button !== 0 || event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) return;
      event.preventDefault();
      updateState({ mode: "paper", year: value }, { focus: true });
    });
    return link;
  };
  back.addEventListener("click", (event) => {
    if (event.button !== 0 || event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) return;
    event.preventDefault();
    updateState({ mode: "browse", year }, { focus: true });
  });

  const picker = element("select", "paper-year-picker");
  picker.setAttribute("aria-label", "切换原卷年份");
  for (const value of years) {
    const option = new Option(value + " 年", value, false, value === year);
    if (value === year) option.className = "paper-current";
    picker.append(option);
  }
  picker.addEventListener("change", () => {
    updateState({ year: Number(picker.value) });
    ui.paperReader.querySelector(".paper-year-picker").focus({ preventScroll: true });
  });
  const switcher = element("div", "paper-switcher");
  switcher.append(
    older ? switchTo(older, "上一套") : element("span", "page-button is-disabled", "上一套"),
    picker,
    newer ? switchTo(newer, "下一套") : element("span", "page-button is-disabled", "下一套"),
  );

  const print = element("button", "paper-print", "打印本卷");
  print.type = "button";
  print.addEventListener("click", () => window.print());

  const toolbar = element("div", "paper-toolbar");
  toolbar.append(back, switcher, print);

  const stage = element("div", "paper-stage");
  const status = element("p", "main-status", "正在加载原卷…");
  status.setAttribute("role", "status");
  stage.append(status);
  ui.paperReader.replaceChildren(toolbar, stage);
  ui.paperReader.setAttribute("aria-labelledby", "paper-reader-title");

  loadPaper(year).then((paper) => {
    if (!stage.isConnected) return;
    const sheet = paperSheet(year, paper.sections ?? [], paper.source);
    stage.replaceChildren(sheet);
    layoutPaper(sheet);
    for (const image of sheet.querySelectorAll("img")) {
      if (!image.complete) image.addEventListener("load", refreshPaper, { once: true });
    }
  }, () => {
    if (!stage.isConnected) return;
    const message = element("p", "main-status", "原卷加载失败，可以重试。");
    const retry = element("button", "text-button", "重试");
    retry.type = "button";
    retry.addEventListener("click", renderPaper);
    message.append(" ", retry);
    stage.replaceChildren(message);
  });
}

function questionPreview(question, html) {
  const cached = previews.get(question.id);
  if (cached) return cached.cloneNode(true);
  const preview = element("span", "question-preview");
  const template = document.createElement("template");
  template.innerHTML = html;
  const stem = template.content.querySelector("p") || template.content.firstElementChild;
  if (stem) {
    for (const display of stem.querySelectorAll(".katex-display")) {
      const formula = display.querySelector(".katex");
      if (formula) display.replaceWith(formula);
    }
    for (const child of stem.querySelectorAll("figure, img, table, ol, ul")) child.remove();
    for (const br of stem.querySelectorAll("br")) br.replaceWith(" ");
    preview.append(...stem.childNodes);
  }
  if (!preview.textContent.trim()) preview.textContent = "展开查看题目";
  previews.set(question.id, preview);
  if (previews.size > PAGE_SIZE * 3) previews.delete(previews.keys().next().value);
  return preview.cloneNode(true);
}

function questionRow(question) {
  const item = element("li");
  item.id = "q-" + question.id;
  const details = element("details", "question");
  const summary = element("summary", "question-summary");
  const number = element("span", "question-number");
  const label = "第 " + question.number + " 题";
  number.append(element("span", "question-year", question.year), element("span", "", label));

  const summaryText = element("span", "question-summary-text");
  const topic = topics.get(question.topic);
  const metadata = [kinds[question.kind] ?? question.kind, topic?.label].filter(Boolean).join(" · ");
  const meta = element("span", "question-metadata", metadata);
  const cachedPreview = previews.get(question.id);
  const preview = cachedPreview?.cloneNode(true) ?? element("span", "question-preview", "正在加载预览…");
  summaryText.append(meta, preview);
  if (!cachedPreview) {
    loadYearEntry("questions", question).then((html) => {
      if (item.isConnected) preview.replaceWith(questionPreview(question, html));
    }, () => { preview.textContent = "展开查看题目"; });
  }
  const mark = element("span", "question-mark");
  mark.setAttribute("aria-hidden", "true");
  summary.append(number, summaryText, mark);
  details.append(summary);
  item.append(details);

  const loadDetail = async () => {
    if (details.children.length > 1) return;
    const status = element("div", "question-detail");
    const message = element("p", "", "正在加载题目…");
    message.setAttribute("role", "status");
    status.append(message);
    details.append(status);
    try {
      const questionBody = await loadYearEntry("questions", question);
      const detail = questionDetail(question, questionBody, false);
      status.replaceWith(detail);
      fitMath(detail);
      if (preview.isConnected && !cachedPreview) {
        preview.replaceWith(questionPreview(question, questionBody));
      }
    } catch {
      message.textContent = "题目加载失败，可以重试。";
      const retry = element("button", "text-button", "重试");
      retry.type = "button";
      retry.addEventListener("click", () => {
        status.remove();
        loadDetail();
      });
      status.append(retry);
    }
  };
  if (openQuestions.has(question.id)) {
    loadDetail();
    details.open = true;
  }

  details.addEventListener("toggle", () => {
    if (details.open) {
      loadDetail();
      openQuestions.add(question.id);
    } else {
      openQuestions.delete(question.id);
    }
  });
  return item;
}

function questionDetail(question, content, practice) {
  const detail = element("div", "question-detail");
  if (practice) {
    detail.append(questionQuiz(question, content));
  } else {
    const body = element("div", "question-body");
    body.innerHTML = content;
    for (const diagram of body.querySelectorAll('img[alt=""]')) {
      const option = diagram.previousElementSibling?.textContent.trim();
      diagram.alt = /^\([A-D]\)$/u.test(option ?? "") ? "选项 " + option + " 的原卷插图" : "原卷插图";
    }
    detail.append(body);
  }
  const actions = element("div", "question-links");
  if (question.label) actions.append(element("span", "", "原卷题号 " + question.label));
  if (Number.isInteger(question.page) && question.page > 0) {
    const source = element("a", "", "合订本第 " + question.page + " 页");
    source.href = "./assets/exam-papers.pdf#page=" + question.page;
    source.target = "_blank";
    source.rel = "noopener";
    actions.append(source);
  }
  if (!practice && question.kind === "choice") {
    const link = element("a", "", "练习此题");
    link.href = makeUrl({ ...state, mode: "practice", kind: "", page: 1 }, question.id);
    link.addEventListener("click", (event) => {
      if (event.button !== 0 || event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) return;
      event.preventDefault();
      updateState({ mode: "practice", kind: "" }, { target: question.id });
    });
    actions.append(link);
  }

  const related = [...new Set(question.related ?? [])]
    .filter((id) => id !== question.topic && topics.has(id));
  if (related.length) actions.append(element("span", "", "关联考点"));
  for (const id of related) {
    const link = element("a", "", topics.get(id).label);
    link.href = makeUrl({ mode: practice ? "practice" : "browse", scope: id });
    link.addEventListener("click", (event) => {
      if (event.button !== 0 || event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) return;
      event.preventDefault();
      updateState({ scope: id, q: "", year: "", kind: "" }, { focus: true });
    });
    actions.append(link);
  }

  const copy = element("button", "text-button", "复制题目链接");
  copy.type = "button";
  copy.addEventListener("click", async () => {
    const url = makeUrl({ mode: practice ? "practice" : "browse", scope: question.topic }, question.id);
    const value = String(url);
    let copied = false;
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(value);
        copied = true;
      }
    } catch {
      // Clipboard permissions can differ between the public hostname and the local server.
    }
    if (!copied) {
      let field = actions.querySelector(".copy-field");
      if (!field) {
        field = element("label", "copy-field");
        const input = element("input");
        input.readOnly = true;
        input.value = value;
        field.append(element("span", "", "题目链接"), input);
        actions.append(field);
      }
      const input = field.querySelector("input");
      input.select();
      try { copied = document.execCommand("copy"); } catch { copied = false; }
      if (copied) {
        field.remove();
        copy.focus();
      } else {
        input.focus();
        input.select();
      }
    }

    ui.copyStatus.textContent = copied ? "已复制题目链接。" : "题目链接已选中，可以手动复制。";
    if (copied) {
      copy.textContent = "已复制";
      setTimeout(() => { copy.textContent = "复制题目链接"; }, 1800);
    }
  });
  actions.append(copy);
  detail.append(actions);
  return detail;
}

function questionQuiz(question, choice) {
  const form = element("form", "quiz");
  const stem = element("div", "quiz-stem");
  // All formula and option markup is generated from the local exam and solution sources.
  stem.innerHTML = choice.stem;
  for (const image of stem.querySelectorAll('img[alt=""]')) image.alt = "原卷插图";

  const options = element("fieldset", "quiz-options");
  options.append(element("legend", "visually-hidden", `第 ${question.number} 题，选择一个答案，${AUTO_SUBMIT_SECONDS} 秒后自动提交`));
  const controls = CHOICE_LETTERS.map((letter, index) => {
    const label = element("label", "quiz-option");
    const input = element("input");
    input.type = "radio";
    input.name = "option";
    input.value = letter;
    const option = element("span", "quiz-option-content");
    const template = document.createElement("template");
    template.innerHTML = choice.options[index];
    for (const paragraph of template.content.querySelectorAll("p")) {
      const inline = element("span");
      inline.append(...paragraph.childNodes);
      paragraph.replaceWith(inline);
    }
    option.append(template.content);
    for (const image of option.querySelectorAll('img[alt=""]')) image.alt = `选项 ${letter} 的原卷插图`;
    const timer = element("span", "quiz-timeout");
    timer.setAttribute("aria-hidden", "true");
    const timerValue = element("span", "quiz-timeout-value", String(AUTO_SUBMIT_SECONDS));
    timer.append(timerValue);
    label.append(input, timer, element("span", "quiz-letter", letter), option);
    options.append(label);
    return { label, input, timer, timerValue };
  });

  const buttons = element("div", "quiz-buttons");
  const submit = element("button", "quiz-submit", "提交答案");
  submit.type = "submit";
  const retry = element("button", "quiz-retry", "重做此题");
  retry.type = "button";
  buttons.append(element("span", "submit-hint", "选中后 3 秒自动提交"), submit, retry);
  const result = element("p", "quiz-result");
  result.setAttribute("role", "status");
  result.tabIndex = -1;
  const explanation = element("section", "quiz-explanation");
  explanation.setAttribute("aria-labelledby", `explanation-${question.id}`);
  form.append(stem, options, buttons, result, explanation);

  const correctAnswer = choice.answers.join(" / ");
  const totalTicks = AUTO_SUBMIT_SECONDS * 10;
  let countdown;

  function stopCountdown() {
    if (countdown) clearInterval(countdown.id);
    countdown = undefined;
    for (const { label, timer, timerValue } of controls) {
      label.removeAttribute("data-counting");
      timer.style.removeProperty("--left");
      timerValue.textContent = String(AUTO_SUBMIT_SECONDS);
    }
  }

  function startCountdown() {
    stopCountdown();
    const selected = controls.find(control => control.input.checked);
    if (!selected || attempts.has(question.id)) return;
    selected.label.dataset.counting = "true";
    let ticks = totalTicks;
    const paint = () => {
      selected.timer.style.setProperty("--left", String((ticks / totalTicks) * 100));
      selected.timerValue.textContent = String(Math.max(1, Math.ceil(ticks / 10)));
    };
    paint();
    const id = setInterval(() => {
      if (!form.isConnected) {
        stopCountdown();
        return;
      }
      ticks -= 1;
      if (ticks <= 0) {
        stopCountdown();
        submitAnswer(selected.input.value);
        return;
      }
      paint();
    }, 100);
    countdown = { id };
  }

  function submitAnswer(option) {
    if (!CHOICE_LETTERS.includes(option) || attempts.has(question.id)) return;
    stopCountdown();
    const earned = saveAttempt(question.id, { option, correct: choice.answers.includes(option) });
    applyAttempt();
    if (earned) result.append(" 鱼群增加了 1 条鱼。");
    result.focus({ preventScroll: true });
  }

  function applyAttempt() {
    const attempt = attempts.get(question.id);
    const answered = Boolean(attempt);
    const correct = choice.answers.includes(attempt?.option);
    if (answered) stopCountdown();
    for (const { label, input } of controls) {
      input.checked = input.value === attempt?.option;
      if (answered && choice.answers.includes(input.value)) label.dataset.state = "correct";
      else if (answered && input.checked) label.dataset.state = "incorrect";
      else delete label.dataset.state;
    }
    options.disabled = answered;
    submit.hidden = answered;
    submit.disabled = true;
    retry.hidden = !answered;
    result.hidden = !answered;
    explanation.hidden = !answered;
    if (answered) {
      result.dataset.state = correct ? "correct" : "incorrect";
      result.textContent = correct ? `答对了！正确答案是 ${correctAnswer}。` : `正确答案是 ${correctAnswer}，你选了 ${attempt.option}。`;
      const title = element("h3", "quiz-explanation-title", "解题解析");
      title.id = `explanation-${question.id}`;
      const body = element("div", "quiz-explanation-body");
      body.innerHTML = choice.explanation;
      explanation.replaceChildren(title, body);
      if (choice.sourceNote) explanation.append(element("p", "quiz-explanation-note", choice.sourceNote));
      fitMath(explanation);
    } else {
      result.textContent = "";
      explanation.replaceChildren();
    }
  }

  options.addEventListener("change", () => {
    submit.disabled = false;
    startCountdown();
  });
  form.addEventListener("submit", (event) => {
    event.preventDefault();
    submitAnswer(new FormData(form).get("option"));
  });
  retry.addEventListener("click", () => {
    saveAttempt(question.id, null);
    applyAttempt();
    controls[0].input.focus();
  });
  activeQuizzes.set(question.id, applyAttempt);
  applyAttempt();
  return form;
}

function renderPagination(count) {
  ui.pagination.hidden = count <= 1;
  if (count <= 1) {
    ui.pagination.replaceChildren();
    return;
  }

  const previous = element("button", "page-button", "上一页");
  const next = element("button", "page-button", "下一页");
  previous.type = next.type = "button";
  previous.disabled = state.page === 1;
  next.disabled = state.page === count;
  previous.addEventListener("click", () => updateState({ page: state.page - 1 }, { focus: true }));
  next.addEventListener("click", () => updateState({ page: state.page + 1 }, { focus: true }));
  const current = element("span", "", "第 " + state.page + " / " + count + " 页");
  ui.pagination.replaceChildren(previous, current, next);
}

function connectControls() {
  for (const [link, mode] of [[ui.matrixMode, "matrix"], [ui.browseMode, "browse"], [ui.practiceMode, "practice"]]) {
    link.addEventListener("click", (event) => {
      if (event.button !== 0 || event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) return;
      event.preventDefault();
      if (state.mode !== mode) {
        const reset = mode === "matrix" || (state.mode === "paper" && mode === "browse");
        const filters = reset ? { scope: "", q: "", year: "" } : {};
        updateState({ ...filters, mode, kind: "" }, { focus: true });
      }
    });
  }
  ui.syllabusToggle.addEventListener("click", () => setMobileMenu(!ui.syllabus.classList.contains("menu-open")));
  const search = () => {
    if (state.q !== ui.search.value) updateState({ q: ui.search.value }, { replace: true });
  };
  ui.search.addEventListener("input", (event) => {
    if (!event.isComposing) search();
  });
  ui.search.addEventListener("compositionend", search);
  ui.filters.addEventListener("submit", (event) => {
    event.preventDefault();
    search();
  });
  ui.year.addEventListener("change", () => updateState({ year: Number(ui.year.value) || "" }));
  ui.kind.addEventListener("change", () => updateState({ kind: ui.kind.value }));
  ui.clearFilters.addEventListener("click", clearFilters);
  window.addEventListener("popstate", readUrl);
  window.addEventListener("hashchange", () => {
    if (location.hash.startsWith("#q-")) readUrl();
  });
}

async function load() {
  setStatus("正在加载真题…");
  try {
    const response = await fetch("./index.json");
    if (!response.ok) throw new Error("HTTP " + response.status);
    const bank = await response.json();
    if (!bank.subjects?.length || !bank.questions?.length) throw new Error("Empty bank");

    for (const subject of bank.subjects) {
      subjects.set(subject.id, subject);
      for (const topic of subject.topics) topics.set(topic.id, { ...topic, subject: subject.id });
    }

    versions = bank.versions;
    questions = bank.questions.map(question => ({
      ...question, subject: topics.get(question.topic).subject,
    })).sort((a, b) => b.year - a.year || a.number - b.number);
    indexQuestions();
    years = [...new Set(questions.map(question => question.year))];
    const range = years.at(-1) + "–" + years[0];
    ui.year.options[0].textContent = range + " 年";
    byId("matrix-description").textContent = range + " 年 · 左右滑动查看年份，点击数字查看真题。";
    const options = years.map((year) => {
      const option = element("option", "", year + " 年");
      option.value = year;
      return option;
    });
    ui.year.replaceChildren(ui.year.options[0], ...options);

    ui.editionYear.textContent = bank.edition;
    ui.yearRange.textContent = range;
    ui.bankTotal.textContent = questions.length + " 题";
    ui.editionData.hidden = false;
    buildScopeNav();
    const library = { subjects: bank.subjects, questions, years, linkTo: linkToBrowse };
    ui.matrix.replaceChildren(buildTopicMatrix(library));
    ui.paperYears.replaceChildren(buildPaperArchive(library));
    readUrl();
    connectControls();
  } catch (error) {
    console.error("Could not load the question bank", error);
    setStatus("题库加载失败，请重试。", "重新加载", load);
  }
}

load();

let mathFitTimer;
window.addEventListener("resize", () => {
  clearTimeout(mathFitTimer);
  mathFitTimer = setTimeout(() => {
    fitMath(ui.practiceReader);
    fitMath(ui.list);
    refreshPaper();
  }, 160);
});

if (document.fonts?.ready) {
  document.fonts.ready.then(() => {
    fitMath(ui.practiceReader);
    fitMath(ui.list);
    refreshPaper();
  });
}


function refreshPaper() {
  layoutPaper(ui.paperReader.querySelector(".paper-sheet"));
}

document.fonts.addEventListener("loadingdone", refreshPaper);
window.addEventListener("beforeprint", () => {
  ui.paperReader.classList.add("printing");
  refreshPaper();
});
window.addEventListener("afterprint", () => {
  ui.paperReader.classList.remove("printing");
  refreshPaper();
});
