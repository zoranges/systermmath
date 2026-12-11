import { learning, subscribe, now, statusOf, statuses, books, mastery, mutate,
  recordAnswer, retryRecord, failure } from "./learning.js";
import { completeQuestion } from "./progress.js";

function tag(name, text, cls) {
  const el = document.createElement(name);
  if (cls) el.className = cls;
  if (text !== undefined) el.textContent = text;
  return el;
}

function button(text, fn, cls) {
  const el = tag("button", text, cls);
  el.type = "button";
  el.addEventListener("click", fn);
  return el;
}

function date(time) {
  return new Date(time).toLocaleString("zh-CN", {hour12: false});
}

const empty = {comments: [], history: []};

class QuestionTools extends HTMLElement {
  connectedCallback() {
    if (!this.bar) this.build();
    this.unsubscribe = subscribe(id => { if (!id || id === this.qid) this.refresh(); });
    this.refresh();
  }

  disconnectedCallback() {
    this.unsubscribe();
    clearTimeout(this.timer);
  }

  get record() { return learning.questions[this.qid] || empty; }

  async save(action, payload) {
    this.error.textContent = "";
    try {
      await mutate(action, {qid: this.qid, ...payload});
      return true;
    } catch (error) {
      this.error.textContent = error.message;
      return false;
    }
  }

  build() {
    this.className = "question-tools";
    this.bar = tag("div", undefined, "qt-bar");
    const tags = tag("div", undefined, "qt-states");
    tags.setAttribute("role", "group");
    tags.setAttribute("aria-label", "掌握状态");
    this.states = {};
    this.collections = {};
    for (const [status, name] of Object.entries(statuses)) {
      const item = button(name, () => this.save("status", {status}));
      item.dataset.state = status;
      tags.append(item);
      this.states[status] = item;
    }
    this.countdown = tag("span", undefined, "qt-countdown");
    const tools = tag("div", undefined, "qt-actions");
    for (const [book, name] of Object.entries(books)) {
      const item = button(name, async () => {
        item.disabled = true;
        await this.save("collect", {book, value: !this.record[book]});
        item.disabled = false;
      }, "qt-book");
      tools.append(item);
      this.collections[book] = item;
    }
    this.commentsButton = button("评论", () => this.toggle("comments"));
    this.stats = button("", () => this.toggle("history"), "qt-stats");
    tools.append(this.commentsButton, this.stats);
    this.bar.append(tags, this.countdown);
    if (this.kind !== "choice") {
      const grade = tag("div", undefined, "qt-grade");
      grade.append(tag("span", "本次自评"));
      for (const correct of [true, false]) {
        grade.append(button(correct ? "做对了" : "做错了", () => {
          completeQuestion(this.qid);
          recordAnswer(this.qid, {correct});
        }));
      }
      this.grade = grade;
      this.append(grade);
    }
    this.error = tag("div", "", "qt-error");
    this.error.setAttribute("role", "alert");
    this.sync = tag("div", "", "qt-error");
    this.panel = tag("div", undefined, "qt-panel");
    this.panel.hidden = true;
    this.append(this.bar, tools, this.sync, this.error, this.panel);
  }

  refresh() {
    const q = this.record;
    const n = q.history.length;
    const last = q.history.at(-1);
    const issue = failure(this.qid);
    this.sync.replaceChildren();
    if (issue) this.sync.append(issue + " ", button("重试", () => retryRecord(this.qid)));
    for (const [key, item] of Object.entries(this.collections)) {
      item.setAttribute("aria-pressed", String(!!q[key]));
      item.title = (q[key] ? "移出" : "收藏到") + books[key];
    }
    if (this.grade) this.grade.firstChild.textContent = last
      ? "上次自评" + (last.correct ? "正确" : "错误") + " · 重新自评" : "本次自评";
    this.commentsButton.textContent = "评论" + (q.comments.length ? " " + q.comments.length : "");
    this.stats.textContent = n ? n + " 次 · 熟练度 " + mastery(q) + "%" : "未练习 · 查看记录";
    this.tick();
    if (this.view === "history") this.showHistory();
    if (this.view === "comments") this.showComments();
  }

  tick() {
    clearTimeout(this.timer);
    const q = this.record;
    const remaining = Math.ceil((q.pendingUntil - now()) / 1000);
    for (const [key, item] of Object.entries(this.states)) {
      item.setAttribute("aria-pressed", String(statusOf(q) === key));
    }
    this.countdown.textContent = "";
    if (remaining > 0) {
      const target = q.history.at(-1).correct ? "熟悉" : "不会";
      this.countdown.textContent = remaining + " 秒后标为「" + target + "」";
      this.timer = setTimeout(() => this.tick(), Math.max(20, q.pendingUntil - now() - (remaining - 1) * 1000 + 5));
    }
  }

  toggle(view) {
    this.view = view === this.view ? "" : view;
    this.commentsButton.setAttribute("aria-expanded", this.view === "comments");
    this.stats.setAttribute("aria-expanded", this.view === "history");
    this.panel.hidden = !this.view;
    this.panel.replaceChildren();
    if (this.view === "history") this.showHistory();
    if (this.view === "comments") {
      if (!this.editor) this.createEditor();
      this.panel.append(this.editor, this.thread);
      this.showComments();
      this.input.focus({preventScroll:true});
    }
  }

  showHistory() {
    this.panel.replaceChildren(tag("div", "12 小时内重复练习计 1 次，保留这一轮的最后结果。熟练度按轮次加权，越新的结果权重越高。"));
    for (const row of [...this.record.history].reverse()) {
      const el = tag("div", undefined, "qt-row");
      const result = tag("strong", (row.option || "自评") + " · " + (row.correct ? "正确" : "错误"));
      result.dataset.correct = row.correct;
      el.append(tag("time", date(row.updated)), result);
      el.title = "本轮开始于 " + date(row.start);
      this.panel.append(el);
    }
  }

  createEditor() {
    this.editor = tag("div", undefined, "qt-editor");
    this.thread = tag("div");
    this.input = tag("textarea");
    this.input.rows = 3;
    this.input.maxLength = 2000;
    this.input.placeholder = "写下思路或疑问，仅自己可见";
    this.input.setAttribute("aria-label", "我的评论");
    this.input.addEventListener("keydown", event => event.stopPropagation());
    this.cancel = button("取消编辑", () => this.resetEditor());
    this.cancel.hidden = true;
    this.send = button("添加评论", async () => {
      const text = this.input.value.trim();
      if (!text) return this.input.focus();
      this.send.disabled = this.input.readOnly = true;
      if (await this.save("comment", {id: this.editId, text})) this.resetEditor();
      this.send.disabled = this.input.readOnly = false;
    }, "qt-primary");
    this.editor.append(this.input, this.cancel, this.send);
  }

  resetEditor() {
    this.input.value = "";
    this.editId = undefined;
    this.send.textContent = "添加评论";
    this.cancel.hidden = true;
  }

  showComments() {
    this.thread.replaceChildren();
    for (const {text, id, updated} of this.record.comments) {
      const meta = tag("div", undefined, "qt-row");
      meta.append(tag("time", date(updated)), button("编辑", () => {
        if (this.input.value && id !== this.editId && !confirm("放弃正在输入的评论？")) return;
        this.editId = id;
        this.input.value = text;
        this.input.focus();
        this.send.textContent = "保存修改";
        this.cancel.hidden = false;
      }), button("删除", async () => {
        if (confirm("删除这条评论？") && await this.save("deleteComment", {id}) && id === this.editId) this.resetEditor();
      }));
      this.thread.append(meta, tag("div", text, "qt-comment"));
    }
  }
}

customElements.define("question-tools", QuestionTools);
export function questionTools({id, kind}) {
  const el = document.createElement("question-tools");
  el.qid = id;
  el.kind = kind;
  return el;
}
