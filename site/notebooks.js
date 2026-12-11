import {scoped} from "./account.js";
import {learning, books, signedIn, subscribe, mutate, failure, retryRecord} from "./learning.js";
import {renderMarkdown} from "./markdown.js";

const byId = id => document.getElementById(id);
const title = byId("title");
const source = byId("source");
const shelves = {...books, comments: "我的评论"};
const draftKey = scoped("notebook-draft");
const narrow = matchMedia("(max-width: 48rem)");
const dates = new Intl.DateTimeFormat("zh-CN", {dateStyle: "medium", timeStyle: "short"});
const find = id => learning.notes.find(note => note.id === id);
let active;
let original;
let busy = false;
let previewTimer;
let wasDirty = false;

function node(tag, text, cls) {
  const el = document.createElement(tag);
  if (text != null) el.textContent = text;
  if (cls) el.className = cls;
  return el;
}
function notify(text = "") {
  byId("message").textContent = text;
}
function dirty() {
  return !!original && (title.value !== original.title || source.value !== original.text);
}
function warn(event) {
  event.preventDefault();
  event.returnValue = true;
}
function updateDraft() {
  const edited = dirty();
  if (edited !== wasDirty) {
    if (edited) window.addEventListener("beforeunload", warn);
    else window.removeEventListener("beforeunload", warn);
    wasDirty = edited;
  }
  // A tab-local recovery copy survives refresh without committing partial text.
  try {
    if (edited) sessionStorage.setItem(draftKey, JSON.stringify({
      id: active, title: title.value, text: source.value, updated: original.updated,
    }));
    else sessionStorage.removeItem(draftKey);
  } catch { /* The unload warning still protects edits. */ }
}
function leaveEditor() {
  if (busy || (dirty() && !confirm("放弃未保存的修改？"))) return false;
  original = null;
  updateDraft();
  return true;
}
function selectBook(id) {
  if (id !== active && leaveEditor()) open(id);
}
function listBooks() {
  for (const button of byId("shelves").querySelectorAll("button")) {
    const key = button.dataset.book;
    button.querySelector("span").textContent = Object.values(learning.questions)
      .reduce((count, q) => count + (key === "comments" ? q.comments.length : Number(!!q[key])), 0);
  }
  byId("library").replaceChildren(...learning.notes.map(note => {
    const button = node("button", note.title);
    button.dataset.book = note.id;
    button.title = note.title;
    return button;
  }));
  for (const button of document.querySelectorAll("[data-book]")) {
    if (button.dataset.book === active) button.setAttribute("aria-current", "page");
    else button.removeAttribute("aria-current");
  }
}
function open(id, recovery) {
  active = id;
  const note = find(id);
  const shelf = Object.hasOwn(shelves, id);
  original = shelf ? null : note ?? {title: "", text: ""};
  byId("collection").hidden = !shelf;
  byId("editor").hidden = shelf;
  notify();
  listBooks();
  history.replaceState(null, "", "?book=" + encodeURIComponent(id));
  if (shelf) {
    showCollection();
    return;
  }
  const data = recovery ?? original;
  title.value = data.title;
  source.value = data.text;
  if (recovery) {
    // Preserve the old version token for conflict detection after a refresh.
    original = {...original, updated: recovery.updated};
    notify("已恢复此标签页中未保存的文字。");
  }
  byId("delete-note").hidden = !note;
  setView(narrow.matches ? "write" : "split");
  editStatus();
  updateDraft();
}
function editStatus() {
  const changed = active !== "new" && find(active)?.updated !== original.updated;
  byId("duplicate").hidden = !changed;
  byId("save").disabled = busy || changed;
  byId("delete-note").disabled = busy || changed;
  byId("length").textContent = source.value.length + " / 50000";
  byId("saved").textContent = changed ? "原笔记已更新或删除" : dirty() ? "未保存"
    : original.updated ? dates.format(original.updated) + " 已保存" : "";
}
function render() {
  clearTimeout(previewTimer);
  if (!byId("preview").hidden) byId("preview").innerHTML = renderMarkdown(source.value);
}
function setView(view) {
  if (narrow.matches && view === "split") view = "write";
  for (const button of byId("views").children) button.setAttribute("aria-pressed", String(button.dataset.view === view));
  byId("panes").dataset.view = view;
  source.hidden = view === "read";
  byId("preview").hidden = view === "write";
  render();
}
function update() {
  editStatus();
  updateDraft();
  clearTimeout(previewTimer);
  previewTimer = setTimeout(render, 180);
}
async function save(copy = false) {
  if (!original || busy || (!copy && byId("save").disabled)) return;
  if (!title.value.trim()) {
    notify("请输入笔记本名称");
    return title.focus();
  }
  if (Object.values(books).includes(title.value.trim())) {
    notify("该名称已用于收藏本，请换一个名称");
    return title.focus();
  }
  const data = {title: title.value.trim(), text: source.value};
  if (!copy && active !== "new") Object.assign(data, {id: active, updated: original.updated});
  const currentTitle = title.value;
  busy = true;
  notify();
  editStatus();
  byId("saved").textContent = "正在保存…";
  try {
    const {id} = await mutate("note", data);
    // The user can keep typing during an upload.
    if (title.value === currentTitle) title.value = data.title;
    active = id;
    original = find(id);
    history.replaceState(null, "", "?book=" + encodeURIComponent(id));
    listBooks();
    byId("delete-note").hidden = false;
    updateDraft();
  } catch (error) {
    notify(error.message);
    await retryRecord();
  } finally {
    busy = false;
    editStatus();
  }
}
async function erase() {
  if (busy || !confirm("删除这本笔记和其中的全部文字？此操作无法撤销。")) return;
  busy = true;
  title.readOnly = source.readOnly = true;
  editStatus();
  try {
    await mutate("deleteNote", {id: active, updated: original.updated});
    open(learning.notes[0]?.id ?? "wrong");
    updateDraft();
  } catch (error) {
    notify(error.message);
  } finally {
    busy = false;
    title.readOnly = source.readOnly = false;
    if (original) editStatus();
  }
}

const catalog = fetch("./index.json").then(response => response.json()).then(index => {
  const topics = new Map(index.subjects.flatMap(s => s.topics.map(t => [t.id, t.label])));
  return new Map(index.questions.map(q => [q.id, topics.get(q.topic)]));
}).catch(() => new Map());
function label(id) {
  const [year, number] = id.split("-");
  return year + " 年 · 第 " + Number(number) + " 题";
}
function showCollection() {
  const key = active;
  const comments = key === "comments";
  const rows = [];
  for (const [qid, q] of Object.entries(learning.questions)) {
    if (comments) {
      for (const comment of q.comments) rows.push({qid, comment});
    } else if (q[key]) rows.push({qid});
  }
  rows.sort((a, b) => comments ? b.comment.updated - a.comment.updated : b.qid.localeCompare(a.qid));
  byId("book-title").textContent = shelves[key];
  const review = byId("review-book");
  review.hidden = comments || !rows.length;
  review.href = "./review.html?filter=" + key;
  review.textContent = "复习本册";
  const entries = byId("entries");
  entries.replaceChildren();
  if (!rows.length) {
    const blank = node("div", null, "nb-empty");
    blank.append(node("h3", comments ? "还没有评论" : "还没有收藏题目"),
      node("p", comments ? "写在题目下的个人评论会汇总在这里。" : "在题目下选择「" + shelves[key] + "」即可收藏。"));
    const link = node("a", "去刷题", "accent");
    link.href = "./study.html";
    blank.append(link);
    entries.append(blank);
    return;
  }
  for (const {qid, comment} of rows) {
    const row = node("article");
    const top = node("div", null, "nb-row");
    const link = node("a", label(qid));
    link.href = "./study.html?q=" + encodeURIComponent(qid);
    const metadata = node("span", null, "nb-muted");
    catalog.then(map => { metadata.textContent = map.get(qid) || ""; });
    const remove = node("button", comments ? "删除" : "移出");
    remove.setAttribute("aria-label", remove.textContent + label(qid) + (comments ? "的评论" : ""));
    remove.onclick = async () => {
      if (comments && !confirm("删除这条评论？")) return;
      remove.disabled = true;
      notify();
      try {
        if (comments) await mutate("deleteComment", {qid, id: comment.id});
        else await mutate("collect", {qid, book: key, value: false});
      } catch (error) {
        remove.disabled = false;
        notify(error.message);
      }
    };
    top.append(link, metadata, remove);
    row.append(top);
    if (comments) row.append(node("p", comment.text), node("span", dates.format(comment.updated), "nb-muted"));
    entries.append(row);
  }
}

function refresh() {
  const error = failure();
  byId("failure").hidden = !error;
  byId("failure").querySelector("span").textContent = error;
  listBooks();
  if (error || busy) return;
  if (!original) return showCollection();
  if (active !== "new" && !dirty() && find(active)?.updated !== original.updated) {
    open(find(active) ? active : "wrong");
  } else editStatus();
}
byId("storage").textContent = signedIn ? "已登录 · 保存至个人账号" : "访客 · 仅保存在当前浏览器";
byId("retry").onclick = () => retryRecord();
byId("new-note").onclick = () => {
  selectBook("new");
  if (active === "new") title.focus();
};
for (const nav of [byId("shelves"), byId("library")]) {
  nav.onclick = event => {
    const button = event.target.closest("button");
    if (button) selectBook(button.dataset.book);
  };
}
for (const button of byId("views").children) button.onclick = () => setView(button.dataset.view);
narrow.addEventListener("change", () => setView(byId("panes").dataset.view || "write"));
title.addEventListener("input", update);
source.addEventListener("input", update);
byId("save").onclick = () => save();
byId("duplicate").onclick = () => save(true);
byId("delete-note").onclick = erase;
document.addEventListener("keydown", event => {
  if (original && (event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "s") {
    event.preventDefault();
    save();
  }
});

let draft;
try { draft = JSON.parse(sessionStorage.getItem(draftKey)); } catch { /* No recovery copy */ }
const book = new URLSearchParams(location.search).get("book");
const initial = book === "new" || Object.hasOwn(shelves, book) || find(book) ? book : learning.notes[0]?.id ?? "wrong";
if (draft && (draft.id === "new" || find(draft.id) || draft.updated)) open(draft.id, draft);
else open(initial);
refresh();
subscribe(refresh);
