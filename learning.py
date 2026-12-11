"""Private notes, collections and question history stored alongside user accounts."""
import json
import re
import secrets
import time
from functools import lru_cache
from pathlib import Path

import cloud

WINDOW_MS = 12 * 60 * 60 * 1000
STATUS_DELAY_MS = 5000
MAX_REQUEST_BYTES = 640 * 1024


class LearningError(Exception):
    def __init__(self, message, status=400):
        super().__init__(message)
        self.status = status


def initialize(db):
    db.executescript("""
        CREATE TABLE IF NOT EXISTS learning_imports (
            user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
            archive TEXT NOT NULL, imported INTEGER NOT NULL,
            PRIMARY KEY (user_id, archive)
        );
        CREATE TABLE IF NOT EXISTS learning_questions (
            user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
            qid TEXT NOT NULL,
            status TEXT CHECK (status IN ('known','unknown','memory')),
            pending_until INTEGER NOT NULL DEFAULT 0,
            wrong INTEGER NOT NULL DEFAULT 0,
            research INTEGER NOT NULL DEFAULT 0,
            PRIMARY KEY (user_id, qid)
        );
        CREATE TABLE IF NOT EXISTS learning_history (
            user_id TEXT NOT NULL, qid TEXT NOT NULL,
            start INTEGER NOT NULL, updated INTEGER NOT NULL,
            correct INTEGER NOT NULL, option TEXT,
            PRIMARY KEY (user_id, qid, start),
            FOREIGN KEY (user_id, qid) REFERENCES learning_questions(user_id, qid) ON DELETE CASCADE
        );
        CREATE TABLE IF NOT EXISTS learning_comments (
            user_id TEXT NOT NULL, qid TEXT NOT NULL,
            id TEXT NOT NULL, text TEXT NOT NULL, updated INTEGER NOT NULL,
            PRIMARY KEY (user_id, qid, id),
            FOREIGN KEY (user_id, qid) REFERENCES learning_questions(user_id, qid) ON DELETE CASCADE
        );
        CREATE TABLE IF NOT EXISTS learning_notes (
            user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
            id TEXT NOT NULL, title TEXT NOT NULL, text TEXT NOT NULL, updated INTEGER NOT NULL,
            PRIMARY KEY (user_id, id)
        );
    """)


@lru_cache(maxsize=2)
def _catalog(site):
    index = json.loads((site / "index.json").read_bytes())
    questions = {q["id"]: None for q in index["questions"]}
    years = {q["year"] for q in index["questions"] if q["kind"] == "choice"}
    for year in years:
        choices = json.loads((site / "practice" / f"{year}.json").read_bytes())
        for qid, item in choices.items():
            questions[qid] = tuple(item["answers"])
    if any(not questions[q["id"]] for q in index["questions"] if q["kind"] == "choice"):
        raise ValueError("Incomplete answer key")
    return questions


def _time_ms():
    return time.time_ns() // 1_000_000


def _text(value, maximum, label, allow_blank=False):
    if (not isinstance(value, str) or len(value) > maximum
            or re.search(r"[\x00\ud800-\udfff]", value)):
        raise LearningError(f"{label}格式错误或超过 {maximum} 个字符")
    if not allow_blank and not value.strip():
        raise LearningError(f"{label}不能为空")
    return value


def _record_id(data):
    key = data.get("id")
    if key is None or key == "":
        return None
    if not isinstance(key, str) or not re.fullmatch("[a-f0-9]{32}", key):
        raise LearningError("记录编号无效")
    return key


def _notes(db, uid):
    rows = db.execute("""SELECT id, title, text, updated FROM learning_notes
                         WHERE user_id=? ORDER BY updated DESC, id""", (uid,))
    return [dict(id=key, title=title, text=text, updated=updated)
            for key, title, text, updated in rows]


def _change_note(db, uid, data, now):
    key = _record_id(data)
    if key:
        row = db.execute("SELECT updated FROM learning_notes WHERE user_id=? AND id=?", (uid, key)).fetchone()
        if not row:
            raise LearningError("笔记本不存在", 404)
        if "updated" in data and data["updated"] != row[0]:
            raise LearningError("这本笔记已在别处更改，请保留当前内容并重新加载", 409)
        now = max(row[0] + 1, now)
    if data["action"] == "deleteNote":
        if not key:
            raise LearningError("请选择笔记本")
        db.execute("DELETE FROM learning_notes WHERE user_id=? AND id=?", (uid, key))
        return key

    title = _text(data.get("title"), 60, "标题").strip()
    if title in ("错题本", "有待研究本"):
        raise LearningError("该名称已用于收藏本，请换一个名称")
    text = _text(data.get("text"), 50000, "笔记", allow_blank=True)
    count, used = db.execute("""SELECT COUNT(*), COALESCE(SUM(length(text)), 0)
                               FROM learning_notes WHERE user_id=? AND id<>?""",
                             (uid, key or "")).fetchone()
    if count >= 200 or used + len(text) > 1_000_000:
        raise LearningError("最多可保存 200 本笔记，正文合计不超过 100 万字符")
    if not key:
        key = secrets.token_hex(16)
        db.execute("INSERT INTO learning_notes VALUES (?,?,?,?,?)", (uid, key, title, text, now))
    else:
        db.execute("""UPDATE learning_notes SET title=?, text=?, updated=?
                      WHERE user_id=? AND id=?""", (title, text, now, uid, key))
    return key


def _change_comment(db, uid, qid, data, now):
    key = _record_id(data)
    if data["action"] == "deleteComment":
        if not key:
            raise LearningError("请选择评论")
        result = db.execute("DELETE FROM learning_comments WHERE user_id=? AND qid=? AND id=?",
                            (uid, qid, key))
        if not result.rowcount:
            raise LearningError("评论不存在", 404)
        return

    text = _text(data.get("text"), 2000, "评论")
    used, count = db.execute("""SELECT COALESCE(SUM(length(text)), 0), COALESCE(SUM(qid=?), 0)
                               FROM learning_comments WHERE user_id=? AND id<>?""",
                             (qid, uid, key or "")).fetchone()
    if count >= 100 or used + len(text) > 1_000_000:
        raise LearningError("每题最多保存 100 条评论，所有评论合计不超过 100 万字符")
    if not key:
        db.execute("INSERT INTO learning_comments VALUES (?,?,?,?,?)",
                   (uid, qid, secrets.token_hex(16), text, now))
    else:
        result = db.execute("""UPDATE learning_comments SET text=?, updated=?
                               WHERE user_id=? AND qid=? AND id=?""", (text, now, uid, qid, key))
        if not result.rowcount:
            raise LearningError("评论不存在", 404)


def _effective_status(status, due, correct, now):
    # A pending change survives tab closure. Resolve on read or before the next
    # answer without a background job or a write during GET.
    if due and now >= due:
        return ("known" if correct else "unknown"), 0
    return status, due


def _questions(db, uid, now, qid=None):
    # Fetch a full snapshot in three indexed queries, or just the changed question.
    clause = " WHERE user_id=?" + (" AND qid=?" if qid else "")
    args = (uid, qid) if qid else (uid,)
    rows = db.execute("SELECT qid,status,pending_until,wrong,research FROM learning_questions" + clause, args)
    result = {
        key: dict(status=status, pendingUntil=due, wrong=bool(wrong), research=bool(research),
                  history=[], comments=[])
        for key, status, due, wrong, research in rows
    }
    for key, start, updated, correct, option in db.execute(
        "SELECT qid,start,updated,correct,option FROM learning_history" + clause + " ORDER BY qid,start", args
    ):
        result[key]["history"].append(dict(start=start, updated=updated, correct=bool(correct), option=option))
    for key, cid, text, updated in db.execute(
        "SELECT qid,id,text,updated FROM learning_comments" + clause + " ORDER BY updated DESC,id", args
    ):
        result[key]["comments"].append(dict(id=cid, text=text, updated=updated))
    for state in result.values():
        if state["pendingUntil"]:
            state["status"], state["pendingUntil"] = _effective_status(
                state["status"], state["pendingUntil"], state["history"][-1]["correct"], now)
    return result


def _answer(db, uid, qid, data, answers, now):
    option = data.get("option")
    if answers is not None:
        if option not in ("A", "B", "C", "D"):
            raise LearningError("请选择有效选项")
        correct = option in answers
    else:
        correct = data.get("correct")
        if option is not None or not isinstance(correct, bool):
            raise LearningError("请标明本次作答是否正确")

    last = db.execute("""SELECT start, correct FROM learning_history WHERE user_id=? AND qid=?
                         ORDER BY start DESC LIMIT 1""", (uid, qid)).fetchone()
    status, due = db.execute("SELECT status,pending_until FROM learning_questions WHERE user_id=? AND qid=?",
                             (uid, qid)).fetchone()
    if last:
        status, _ = _effective_status(status, due, last[1], now)
    # Anchor to the first answer. A correction never extends the 12-hour window.
    if last and now - last[0] < WINDOW_MS:
        db.execute("""UPDATE learning_history SET updated=?, correct=?, option=?
                      WHERE user_id=? AND qid=? AND start=?""", (now, correct, option, uid, qid, last[0]))
    else:
        db.execute("INSERT INTO learning_history VALUES (?,?,?,?,?,?)", (uid, qid, now, now, correct, option))
    db.execute("""UPDATE learning_questions SET status=?, pending_until=? WHERE user_id=? AND qid=?""",
               (status, now + STATUS_DELAY_MS, uid, qid))


def _change_question(db, uid, data, now, catalog):
    qid = data.get("qid")
    if not isinstance(qid, str) or qid not in catalog:
        raise LearningError("题目编号无效")
    db.execute("INSERT OR IGNORE INTO learning_questions (user_id,qid) VALUES (?,?)", (uid, qid))
    action = data["action"]
    if action == "answer":
        _answer(db, uid, qid, data, catalog[qid], now)
    elif action == "status":
        if "status" not in data or data["status"] not in (None, "known", "unknown", "memory"):
            raise LearningError("状态无效")
        db.execute("UPDATE learning_questions SET status=?,pending_until=0 WHERE user_id=? AND qid=?",
                   (data["status"], uid, qid))
    elif action == "collect":
        book, value = data.get("book"), data.get("value")
        if book not in ("wrong", "research") or not isinstance(value, bool):
            raise LearningError("收藏本或操作无效")
        db.execute(f"UPDATE learning_questions SET {book}=? WHERE user_id=? AND qid=?", (value, uid, qid))
    elif action in ("comment", "deleteComment"):
        _change_comment(db, uid, qid, data, now)
    else:
        raise LearningError("操作无效")
    return _questions(db, uid, now, qid)[qid]


def _merge_rounds(db, uid, qid, rows, answers, now):
    """Fold old visitor attempts into the same fixed 12-hour windows."""
    if not isinstance(rows, list) or len(rows) > 20000:
        raise LearningError("访客练习记录格式无效")
    if not rows:
        return
    attempts = []
    for item in rows:
        if not isinstance(item, dict):
            raise LearningError("访客练习记录格式无效")
        start, updated = item.get("start"), item.get("updated")
        if (type(start) is not int or type(updated) is not int or
                not 0 < start <= updated <= now + 300_000 or updated - start >= WINDOW_MS):
            raise LearningError("访客练习时间无效")
        option, correct = item.get("option"), item.get("correct")
        if answers is not None and option in ("A", "B", "C", "D"):
            correct = option in answers
        elif answers is not None or option is not None or type(correct) is not bool:
            raise LearningError("访客答案无效")
        attempts.append((start, updated, correct, option))
    existing = db.execute("""SELECT start,updated,correct,option FROM learning_history
                              WHERE user_id=? AND qid=?""", (uid, qid))
    attempts.extend(existing)
    merged = []
    for row in sorted(attempts, key=lambda r: r[0]):
        if not merged or row[0] - merged[-1][0] >= WINDOW_MS:
            merged.append(row)
        elif row[1] >= merged[-1][1]:
            if row[1] - merged[-1][0] >= WINDOW_MS:
                merged.append((row[1], *row[1:]))
            else:
                merged[-1] = (merged[-1][0], *row[1:])
    db.execute("DELETE FROM learning_history WHERE user_id=? AND qid=?", (uid, qid))
    db.executemany("INSERT INTO learning_history VALUES (?,?,?,?,?,?)",
                   ((uid, qid, *row) for row in merged))


def _import_guest(db, uid, key, now, catalog):
    """An explicitly claimed visitor archive can be imported once per account."""
    if not isinstance(key, str) or not re.fullmatch("archive:[a-f0-9]{64}", key):
        raise LearningError("访客副本编号无效")
    if db.execute("SELECT 1 FROM learning_imports WHERE user_id=? AND archive=?", (uid, key)).fetchone():
        return
    archive = cloud.read_value(db, uid, key)
    if (not isinstance(archive, dict) or archive.get("source") != "guest"
            or archive.get("key") != "learning" or not isinstance(archive.get("value"), dict)):
        raise LearningError("未找到访客副本")
    data = archive["value"]
    notes, questions = data.get("notes"), data.get("questions")
    if not isinstance(notes, list) or not isinstance(questions, dict):
        raise LearningError("访客数据无效")
    known = {(n["title"], n["text"]) for n in _notes(db, uid)}
    for note in notes:
        if not isinstance(note, dict):
            raise LearningError("访客笔记无效")
        title = _text(note.get("title"), 60, "标题").strip()
        text = _text(note.get("text"), 50000, "笔记", allow_blank=True)
        if (title, text) not in known:
            _change_note(db, uid, dict(action="note", title=title, text=text), now)
            known.add((title, text))

    for qid, q in questions.items():
        if qid not in catalog or not isinstance(q, dict) or not isinstance(q.get("comments"), list):
            raise LearningError("访客题目数据无效")
        status = q.get("status")
        if status not in ("known", "unknown", "memory", None):
            raise LearningError("访客题目标记无效")
        rows = q.get("history")
        db.execute("INSERT OR IGNORE INTO learning_questions (user_id,qid) VALUES (?,?)", (uid, qid))
        _merge_rounds(db, uid, qid, rows, catalog[qid], now)
        if rows and q.get("pendingUntil"):
            option = rows[-1].get("option")
            correct = option in catalog[qid] if option else rows[-1]["correct"]
            status = "known" if correct else "unknown"
        db.execute("""UPDATE learning_questions SET wrong=MAX(wrong,?), research=MAX(research,?),
                   status=COALESCE(status,?) WHERE user_id=? AND qid=?""",
                   (int(bool(q.get("wrong"))), int(bool(q.get("research"))), status, uid, qid))
        for comment in reversed(q["comments"]):
            if not isinstance(comment, dict):
                raise LearningError("访客评论无效")
            _change_comment(db, uid, qid, dict(action="comment", text=comment.get("text")), now)
    db.execute("INSERT INTO learning_imports VALUES (?,?,?)", (uid, key, now))


def handle(db, key, data, directory, *, include_notes=True):
    """Read a consistent snapshot or apply one serialized change for this session."""
    db.execute("PRAGMA foreign_keys=ON")
    with db:
        db.execute("BEGIN IMMEDIATE" if data is not None else "BEGIN")
        now = _time_ms()
        session = db.execute("SELECT user_id FROM sessions WHERE token=? AND expires>?",
                             (key, now // 1000)).fetchone()
        if not session:
            raise LearningError("请登录后重试", 401)
        uid = session[0]
        if data is None:
            snapshot = dict(userId=uid, questions=_questions(db, uid, now), now=now)
            if include_notes:
                snapshot["notes"] = _notes(db, uid)
            return snapshot
        if uid != data.get("userId"):
            raise LearningError("登录账号已变更，请刷新页面", 409)
        action = data.get("action")
        if action in ("note", "deleteNote"):
            saved = _change_note(db, uid, data, now)
            return dict(notes=_notes(db, uid), id=saved, now=now)
        if not action:
            raise LearningError("操作无效")
        site = Path(directory)
        if not (site / "index.json").is_file():
            site = Path(__file__).with_name("site")
        try:
            catalog = _catalog(site)
        except (OSError, ValueError):
            raise LearningError("暂时不能读取题库，请稍后重试", 503)
        if action == "importGuest":
            _import_guest(db, uid, data.get("archive"), now, catalog)
            return dict(imported=data["archive"], now=now)
        return dict(question=_change_question(db, uid, data, now, catalog), now=now)
