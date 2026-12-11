import { readCloud, signedIn } from "./cloud.js";
import { questionTools } from "./question-tools.js";
import { openDraft } from "./draft.js";
import { onAttemptChange, readAttempts, writeAttempt } from "./progress.js";

const byId = id => document.getElementById(id);
const collection = byId("collection");
const jump = byId("jump");
const problem = byId("problem");
const solution = byId("solution");
const reasoning = byId("reasoning");
const notice = byId("notice");
const workbook = byId("workbook");
const names = { choice: "选择题", fill: "填空题", written: "解答题" };
const cache = new Map();
const topics = new Map();
const attempts = readAttempts();
// A review tests recall without first showing the original answer.
const reviewAttempts = new Map();
let bank;
let list = [];
let current;
let mode;
let renderId = 0;
let updateGrade;

function node(tag, className, text) {
  const item = document.createElement(tag);
  if (className) item.className = className;
  if (text != null) item.textContent = text;
  return item;
}

function read(path) {
  if (cache.has(path)) return cache.get(path);
  const request = fetch("./" + path + "?v=" + bank.versions[path]).then(response => {
    if (!response.ok) throw new Error(path);
    return response.json();
  }).catch(error => {
    if (cache.get(path) === request) cache.delete(path);
    throw error;
  });
  cache.set(path, request);
  if (cache.size > 8) cache.delete(cache.keys().next().value);
  return request;
}

function selectMode(nextMode, value) {
  mode = nextMode;
  byId("years").setAttribute("aria-pressed", String(mode === "year"));
  byId("topics").setAttribute("aria-pressed", String(mode === "topic"));
  collection.replaceChildren();
  if (mode === "year") {
    const years = [...new Set(bank.questions.map(q => q.year))].sort((a, b) => b - a);
    for (const year of years) collection.add(new Option(year + " 年 · 数学一", year));
  } else {
    for (const subject of bank.subjects) {
      const group = node("optgroup");
      group.label = subject.label;
      for (const topic of subject.topics) {
        const count = bank.questions.filter(q => q.topic === topic.id).length;
        const option = new Option(topic.label + " · " + count + " 题", topic.id);
        option.disabled = !count;
        group.append(option);
      }
      collection.append(group);
    }
  }
  if ([...collection.options].some(o => o.value === value && !o.disabled)) collection.value = value;
}

function selectList(id) {
  if (mode !== "review") {
    list = bank.questions.filter(q => String(q[mode]) === collection.value)
      .sort((a, b) => b.year - a.year || a.number - b.number);
  }
  jump.replaceChildren(...list.map((q, index) => {
    const label = (index + 1) + " / " + list.length;
    return new Option(mode === "year" ? label : label + "　" + q.year + " · 第 " + q.number + " 题", q.id);
  }));
  const position = list.findIndex(q => q.id === id);
  show(Math.max(position, 0));
}

async function startReview(id) {
  mode = "review";
  document.querySelector(".switch").hidden = true;
  collection.hidden = true;
  byId("review-link").hidden = true;
  byId("review-label").hidden = false;
  byId("exit").textContent = "‹ 返回复习";
  byId("exit").href = "./review.html";

  let ids;
  if (signedIn) {
    const {value} = await readCloud("review");
    if (value?.filter?.startsWith("?")) byId("exit").href += value.filter;
    ids = value?.ids;
  } else {
    const params = new URLSearchParams(location.search);
    const keys = ["year","kind","topic"].filter(key => params.has(key));
    ids = bank.questions.filter(q => keys.every(key => String(q[key]) === params.get(key)))
      .sort((a,b) => b.year - a.year || a.number - b.number).map(q => q.id);
    const query = new URLSearchParams({filter: "all"});
    for (const key of keys) query.set(key, params.get(key));
    byId("exit").href += "?" + query;
  }
  const lookup = new Map(bank.questions.map(q => [q.id, q]));
  if (Array.isArray(ids)) {
    list = [...new Set(ids)].map(key => lookup.get(key)).filter(Boolean);
  }
  if (lookup.has(id) && !list.includes(lookup.get(id))) list = [lookup.get(id)];
  if (!list.length) {
    notice.textContent = "复习列表已失效，请返回复习页重新选择题目。";
    return;
  }
  selectList(id);
}

function fitFormulas() {
  if (workbook.hidden) return;
  const blocks = workbook.querySelectorAll(".katex-display > .katex");
  for (const block of blocks) block.style.removeProperty("font-size");
  const sizes = [];
  for (const block of blocks) {
    const box = block.closest(".solution-equation") ?? block.parentElement;
    const available = box.clientWidth - 8;
    if (available > 0 && block.scrollWidth > available) {
      const size = parseFloat(getComputedStyle(block).fontSize);
      sizes.push([block, Math.max(13, size * available / block.scrollWidth)]);
    }
  }
  for (const [block, size] of sizes) block.style.fontSize = size + "px";
}

let lastWidth;
new ResizeObserver(([entry]) => {
  if (lastWidth === entry.contentRect.width) return;
  lastWidth = entry.contentRect.width;
  fitFormulas();
}).observe(workbook);
document.fonts.addEventListener("loadingdone", fitFormulas);

function renderOptions(choice) {
  const options = node("fieldset", "study-options");
  options.append(node("legend", "visually-hidden", "选择一个答案"));
  const rows = choice.options.map((markup, i) => {
    const letter = "ABCD"[i];
    const row = node("label");
    const input = node("input", "visually-hidden");
    input.type = "radio";
    input.name = "answer";
    input.value = letter;
    const content = node("div", "choice-body");
    content.innerHTML = markup;
    const number = content.querySelector("ol:has(> li:only-child:empty)");
    if (number) number.replaceWith(String(number.start));
    row.append(input, node("span", "letter", letter), content);
    options.append(row);
    return { row, input };
  });
  const images = options.querySelectorAll("img");
  if (images.length === 1 && options.lastElementChild.contains(images[0])) {
    problem.querySelector(".stem").append(images[0]);
  }
  const actions = node("div", "grading");
  const feedback = node("span");
  feedback.setAttribute("role", "status");
  const retry = node("button", "", "重做此题");
  retry.type = "button";
  actions.append(feedback, retry);
  problem.append(options, actions);
  const displayed = mode === "review" ? reviewAttempts : attempts;
  const answer = choice.answers.join(" / ");
  const id = current.id;
  updateGrade = () => {
    const attempt = displayed.get(id);
    for (const { row, input } of rows) {
      input.checked = input.value === attempt?.option;
      delete row.dataset.result;
      if (attempt && choice.answers.includes(input.value)) row.dataset.result = "right";
      else if (input.checked) row.dataset.result = "wrong";
    }
    actions.hidden = !attempt;
    if (attempt) {
      const correct = choice.answers.includes(attempt.option);
      feedback.dataset.state = correct ? "right" : "wrong";
      feedback.textContent = correct ? "回答正确，答案为 " + answer + "。" : "正确答案是 " + answer + "，你选了 " + attempt.option + "。";
    } else {
      feedback.textContent = "";
    }
    solution.open = Boolean(attempt);
  };
  options.onchange = event => {
    const option = event.target.value;
    const attempt = { option, correct: choice.answers.includes(option) };
    displayed.set(id, attempt);
    attempts.set(id, attempt);
    writeAttempt(id, attempt);
    updateGrade();
  };
  retry.onclick = () => {
    displayed.delete(id);
    attempts.delete(id);
    writeAttempt(id, null);
    updateGrade();
    rows[0].input.focus();
  };
  updateGrade();
}

onAttemptChange(latest => {
  const previous = attempts.get(current?.id)?.option;
  attempts.clear();
  for (const [id, attempt] of latest) attempts.set(id, attempt);
  if (mode !== "review" && previous !== attempts.get(current?.id)?.option) updateGrade?.();
});

async function show(index) {
  const request = ++renderId;
  current = list[index];
  updateGrade = null;
  const { year, number, id, kind, topic } = current;
  const url = new URL(location.href);
  if (mode === "review") url.searchParams.set("q", id);
  else url.search = new URLSearchParams({ [mode]: collection.value, id });
  history.replaceState(null, "", url);
  if (mode !== "review") {
    byId("exit").href = "./bank.html?mode=browse&" + (mode === "year" ? "year=" + year : "scope=" + topic);
  }
  byId("subject").textContent = topics.get(topic) + " / " + names[kind];
  byId("heading").textContent = year + " 年 · 第 " + number + " 题";
  document.title = year + " 年第 " + number + " 题 · 沉浸刷题";
  byId("position").max = list.length;
  byId("position").value = index + 1;
  jump.value = id;
  byId("prev").disabled = index === 0;
  byId("next").textContent = index + 1 === list.length ? "回到首题" : "下一题";
  workbook.hidden = true;
  solution.open = false;
  solution.ontoggle = null;
  reasoning.replaceChildren();
  notice.hidden = false;
  notice.textContent = "正在载入题目…";
  window.scrollTo(0, 0);
  try {
    const choice = kind === "choice";
    const path = (choice ? "practice/" : "questions/") + year + ".json";
    const [data] = await Promise.all([read(path), openDraft(id)]);
    if (request !== renderId) return;
    const entry = data[id];
    if (!entry) throw new Error(id);
    const stem = node("div", "stem");
    stem.innerHTML = choice ? entry.stem : entry;
    problem.replaceChildren(stem);
    byId("learning").replaceChildren(questionTools(current));
    if (choice) {
      byId("draft").before(solution);
      renderOptions(entry);
    } else {
      byId("draft").after(solution);
    }
    for (const image of problem.querySelectorAll('img[alt=""]')) image.alt = "试题插图";
    solution.ontoggle = async () => {
      if (!solution.open) return;
      if (reasoning.childElementCount) {
        fitFormulas();
        return;
      }
      reasoning.textContent = "正在载入解析…";
      try {
        const html = choice ? entry.explanation : (await read("derivations/" + year + ".json"))[id];
        if (request !== renderId) return;
        if (!html) throw new Error(id);
        reasoning.innerHTML = html;
        if (choice) reasoning.prepend(node("strong", "", "正确答案　" + entry.answers.join(" / ")));
        if (entry.sourceNote) reasoning.append(node("p", "source-note", entry.sourceNote));
        fitFormulas();
      } catch {
        if (request === renderId) reasoning.textContent = "解析加载失败，请收起后重新展开。";
      }
    };
    notice.hidden = true;
    workbook.hidden = false;
    fitFormulas();
  } catch {
    if (request === renderId) retry(() => show(index));
  }
}

function retry(action) {
  notice.hidden = false;
  notice.textContent = "载入失败，请检查网络。";
  const button = node("button", "", "重试");
  button.onclick = action;
  notice.append(button);
}

async function start() {
  try {
    const response = await fetch("./index.json");
    if (!response.ok) throw new Error("index");
    bank = await response.json();
    for (const subject of bank.subjects) {
      for (const topic of subject.topics) topics.set(topic.id, subject.label + " / " + topic.label);
    }
    const params = new URLSearchParams(location.search);
    const id = params.get("q") || params.get("id");
    if (params.get("review") === "1") {
      await startReview(id);
    } else {
      const initial = topics.has(params.get("topic")) ? "topic" : "year";
      const target = bank.questions.find(q => q.id === id);
      selectMode(initial, target ? String(target[initial]) : params.get(initial));
      selectList(id);
    }
    byId("years").onclick = () => {
      if (mode === "year") return;
      selectMode("year", String(current.year));
      selectList(current.id);
    };
    byId("topics").onclick = () => {
      if (mode === "topic") return;
      selectMode("topic", current.topic);
      selectList(current.id);
    };
    collection.onchange = () => selectList();
    jump.onchange = () => show(jump.selectedIndex);
    byId("prev").onclick = () => show(jump.selectedIndex - 1);
    byId("next").onclick = () => show((jump.selectedIndex + 1) % list.length);
  } catch {
    retry(start);
  }
}

start();
