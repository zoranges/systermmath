import { scoped } from "./account.js";
import { learning, signedIn, statusOf, statuses, books, mastery, now, subscribe, failure, retryRecord } from "./learning.js";

const byId = id => document.getElementById(id);
const kinds = {choice:"选择题", fill:"填空题", written:"解答题"};
const categories = {done:"已练习", ...statuses, missed:"最近答错", ...books, all:"全部真题"};
const params = new URLSearchParams(location.search);
const filters = ["mastery", "topic", "year", "kind", "sort"].map(byId);
const topics = new Map();
const buttons = new Map();
let group = Object.hasOwn(categories, params.get("filter")) ? params.get("filter") : "done";
let questions, matches;
let limit = 30;
let timer;

function node(tag, text, cls) {
  const el = document.createElement(tag);
  if (text != null) el.textContent = text;
  if (cls) el.className = cls;
  return el;
}

function saveFilters() {
  const query = new URLSearchParams({filter:group});
  for (const el of filters) if (el.value) query.set(el.id, el.value);
  history.replaceState(null, "", "?" + query);
  limit = 30;
  render();
}

function start(qid) {
  if (!matches.length) return;
  try {
    sessionStorage.setItem(scoped("math-review-list"), JSON.stringify(matches.map(q => q.id)));
    sessionStorage.setItem(scoped("math-review-url"), location.search);
    location.assign("./study.html?review=1&q=" + encodeURIComponent(qid || matches[0].id));
  } catch {
    byId("failure").textContent = "无法保存复习顺序，请允许使用浏览器存储。";
  }
}

function list() {
  const rows = byId("rows");
  rows.replaceChildren();
  if (!matches.length) {
    const empty = node("div", null, "rv-empty");
    empty.append(node("h3", group === "done" && !Object.keys(learning.questions).length
      ? "完成第一道题后，就能在这里复习" : "当前条件下没有题目"));
    const link = node("a", "前往题库");
    link.href = "./bank.html?mode=practice";
    empty.append(link);
    rows.append(empty);
  }
  for (const q of matches.slice(0, limit)) {
    const row = node("button", null, "rv-row");
    const title = node("span", null, "rv-title");
    title.append(node("strong", q.year + " 年 · 第 " + q.number + " 题"),
      node("small", kinds[q.kind] + "　" + topics.get(q.topic)));
    const badge = node("span", statuses[q.status] || "未标记", "rv-badge");
    if (q.status) badge.dataset.state = q.status;
    const details = node("span", null, "rv-info");
    const last = q.last;
    details.append(node("span", q.times ? q.times + " 次 · 上次" + (last.correct ? "正确" : "错误") : "未练习"));
    if (last) details.append(node("small", new Date(last.updated).toLocaleDateString("zh-CN")));
    const score = node("span", q.score === null ? "—" : q.score + "%", "rv-score");
    const meter = node("progress");
    meter.max = 100;
    meter.value = q.score ?? 0;
    meter.setAttribute("aria-label", "熟练度");
    score.append(meter);
    row.append(title, badge, details, score);
    row.onclick = () => start(q.id);
    rows.append(row);
  }
  byId("more").hidden = limit >= matches.length;
}

function render() {
  clearTimeout(timer);
  const warning = byId("failure");
  warning.replaceChildren();
  if (failure()) {
    const retry = node("button", "重新加载");
    retry.onclick = () => retryRecord();
    warning.append(failure(), retry);
  }
  const time = now();
  const data = questions.map(q => {
    const record = learning.questions[q.id];
    const last = record?.history.at(-1);
    return {...q, status:statusOf(record), score:mastery(record), last,
      times:record?.history.length || 0, wrong:record?.wrong, research:record?.research};
  });
  const practiced = data.filter(q => q.times);
  const total = practiced.reduce((n, q) => n + q.times, 0);
  const missed = practiced.filter(q => !q.last.correct).length;
  byId("headline").textContent = "已练 " + practiced.length + " 题";
  byId("overview").textContent = "累计 " + total + " 次练习　·　最近答错 " + missed + " 题";
  const [level, topic, year, kind, sort] = filters.map(el => el.value);
  const subset = data.filter(q => (!year || q.year === Number(year)) && (!kind || kind === q.kind)
    && (!topic || q.topic === topic) && (!level || (q.score !== null &&
      (level === "low" ? q.score < 60 : level === "middle" ? q.score >= 60 && q.score < 80 : q.score >= 80))));
  for (const [key, button] of buttons) {
    const items = subset.filter(q => {
      if (key === "all") return true;
      if (key === "done") return q.times > 0;
      if (key === "missed") return q.last && !q.last.correct;
      if (key in books) return q[key];
      return q.status === key;
    });
    button.lastChild.textContent = items.length;
    button.setAttribute("aria-pressed", key === group);
    if (key === group) matches = items;
  }
  matches.sort((a,b) => {
    let order;
    if (sort === "times") order = a.times - b.times;
    else if (!a.last || !b.last) order = Number(!a.last) - Number(!b.last);
    else if (sort === "older" || sort === "newer") order = (a.last.updated - b.last.updated) * (sort === "older" ? 1 : -1);
    else order = (a.score - b.score) * (sort === "asc" ? 1 : -1);
    return order || b.year - a.year || a.number - b.number;
  });
  byId("start").disabled = !matches.length || Boolean(failure());
  byId("total").textContent = categories[group] + " · " + matches.length + " 题";
  list();
  const pending = Object.values(learning.questions).map(q => q.pendingUntil).filter(t => t > time);
  if (pending.length) timer = setTimeout(render, Math.max(0, Math.min(...pending) - now()) + 10);
}

async function init() {
  const response = await fetch("./index.json");
  const bank = await response.json();
  questions = bank.questions;
  byId("storage").textContent = signedIn ? "账号记录" : "访客记录 · 仅本机保存";
  for (const subject of bank.subjects) {
    const group = node("optgroup");
    group.label = subject.label;
    for (const topic of subject.topics) {
      topics.set(topic.id, topic.label);
      group.append(new Option(topic.label, topic.id));
    }
    byId("topic").append(group);
  }
  for (const year of [...new Set(questions.map(q => q.year))].sort((a,b)=>b-a)) {
    byId("year").add(new Option(year + " 年", year));
  }
  for (const [key, name] of Object.entries(categories)) {
    const button = node("button", name);
    button.append(node("span"));
    button.dataset.filter = key;
    button.onclick = () => { group = key; saveFilters(); };
    buttons.set(key, button);
    byId("groups").append(button);
  }
  for (const el of filters) {
    if ([...el.options].some(o => o.value === params.get(el.id))) el.value = params.get(el.id);
    el.onchange = saveFilters;
  }
  byId("reset").onclick = () => {
    for (const el of filters) el.selectedIndex = 0;
    group = "done";
    saveFilters();
  };
  byId("more").onclick = () => { limit += 30; list(); };
  byId("start").onclick = () => start();
  subscribe(render);
  render();
}
init().catch(() => { byId("failure").textContent = "载入复习题目失败，请刷新重试"; });
