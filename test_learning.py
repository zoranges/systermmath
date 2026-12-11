"""Exercise learning sessions through the same local HTTP handler as production."""
import hashlib
import json
import secrets
import sqlite3
import tempfile
import threading
import unittest
from concurrent.futures import ThreadPoolExecutor
from contextlib import closing
from functools import partial
from http.client import HTTPConnection
from pathlib import Path
from unittest.mock import patch

from server import Accounts, ThreadingHTTPServer
from test_accounts import Handler


class LearningTests(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.path = Path(tmp.name) / "db"
        directory = str(Path(__file__).with_name("site"))
        self.server = ThreadingHTTPServer(("127.0.0.1", 0), partial(Handler, directory=directory))
        self.addCleanup(self.server.server_close)
        self.origin = f"http://127.0.0.1:{self.server.server_port}"
        self.server.accounts = Accounts(self.path, self.origin)
        threading.Thread(target=self.server.serve_forever, args=(.05,), daemon=True).start()
        self.addCleanup(self.server.shutdown)

    def request(self, data=None, *, cookie="", status=200, origin=None, route="learning"):
        headers = {"Origin": origin or self.origin, "Content-Type": "application/json", "Cookie": cookie}
        with closing(HTTPConnection(*self.server.server_address, timeout=10)) as conn:
            conn.request("GET" if data is None else "POST", f"/api/{route}",
                         None if data is None else json.dumps(data), headers)
            response = conn.getresponse()
            result = json.loads(response.read())
            self.assertEqual(response.status, status, result)
            self.assertEqual(response.getheader("Cache-Control"), "no-store")
            if status >= 400:
                self.assertIsInstance(result.get("error"), str)
            if route == "register":
                return result["user"]["id"], response.getheader("Set-Cookie").split(";")[0]
            return result

    def register(self, name="学生"):
        return self.request({"name": name, "password": secrets.token_urlsafe(20)}, route="register")

    def post(self, auth, action, expected=200, **fields):
        uid, cookie = auth
        return self.request(dict(action=action, userId=uid, **fields), cookie=cookie, status=expected)

    def test_rounds_grading_and_status_deadlines(self):
        auth = self.register()
        qid = "2025-01"  # B
        read = lambda: self.request(cookie=auth[1])["questions"][qid]
        start = self.request(cookie=auth[1])["now"]
        with patch("learning._time_ms", return_value=start) as clock:
            q = self.post(auth, "answer", qid=qid, correct=True, option="A")["question"]
            self.assertFalse(q["history"][0]["correct"])
            self.assertFalse(q["wrong"])  # collections remain an independent decision
            self.assertEqual(q["pendingUntil"], start + 5000)
            self.assertIsNone(q["status"])
            clock.return_value += 4999
            self.assertIsNone(read()["status"])
            self.post(auth, "answer", qid=qid, correct=False, option="B")
            clock.return_value += 1
            self.assertIsNone(read()["status"])
            clock.return_value += 4999
            q = read()
            self.assertEqual((q["status"], q["pendingUntil"]), ("known", 0))
            self.assertEqual(q["history"], [
                {"start": start, "updated": start + 4999, "option": "B", "correct": True}
            ])
            clock.return_value = start + 43_200_000 - 1
            q = self.post(auth, "answer", qid=qid, option="C")["question"]
            self.assertEqual(q["status"], "known")
            self.assertEqual(len(q["history"]), 1)
            clock.return_value += 1
            q = self.post(auth, "answer", qid=qid, option="D")["question"]
            self.assertEqual([row["option"] for row in q["history"]], ["C", "D"])
            clock.return_value += 5000
            self.assertEqual(read()["status"], "unknown")
            self.post(auth, "answer", qid=qid, option="B")
            self.post(auth, "status", qid=qid, status="memory")
            clock.return_value += 6000
            self.assertEqual(read()["status"], "memory")
            self.assertEqual(read()["pendingUntil"], 0)
            before = read()["history"]
            self.post(auth, "status", qid=qid, status="known")
            self.assertEqual(read()["history"], before)
            self.post(auth, "answer", qid=qid, option="D")
            clock.return_value += 5000
            self.assertEqual(read()["status"], "unknown")

    def test_multiple_answers_self_grading_and_books(self):
        auth = self.register()
        for option in ("B", "D"):
            q = self.post(auth, "answer", qid="2022-02", option=option)["question"]
            self.assertTrue(q["history"][0]["correct"])
        qid = "2025-22"
        self.post(auth, "answer", qid=qid, correct=False, option=None)
        for book in ("research", "wrong"):
            self.post(auth, "collect", qid=qid, book=book, value=True)
        q = self.post(auth, "answer", qid=qid, correct=True)["question"]
        self.assertTrue(q["research"] and q["wrong"])
        self.assertEqual(len(q["history"]), 1)
        self.assertIsNone(q["history"][0]["option"])
        q = self.post(auth, "collect", qid=qid, book="wrong", value=False)["question"]
        self.assertFalse(q["wrong"])
        self.assertTrue(q["research"])

    def test_private_content_and_version_conflict(self):
        alice, bob = self.register("甲同学"), self.register("乙同学")
        qid = "2000-01"
        text = r"## 极限" + "\n" + r"$$\lim_{x\to 0}\frac{\sin x}{x}=1$$"
        note = self.post(alice, "note", id="", title="复习笔记", text=text)
        key = note["id"]
        version = note["notes"][0]["updated"]
        comment = self.post(alice, "comment", qid=qid, text="问题")["question"]["comments"][0]["id"]
        self.post(alice, "comment", qid=qid, id=comment, text="已解决")
        self.post(alice, "deleteComment", 404, qid="2000-02", id=comment)
        self.server.accounts = Accounts(self.path, self.origin)
        snapshot = self.request(cookie=alice[1])
        self.assertEqual(snapshot["notes"][0]["text"], text)
        practice = self.request(cookie=alice[1], route="learning?view=questions")
        self.assertNotIn("notes", practice)
        self.assertEqual(practice["questions"], snapshot["questions"])
        self.assertEqual(snapshot["questions"][qid]["comments"][0]["text"], "已解决")
        self.assertNotIn("2000-02", snapshot["questions"])
        self.assertEqual(snapshot["userId"], alice[0])
        self.post(alice, "note", id=key, title="新标题", text="", updated=version)
        self.post(alice, "note", 409, id=key, title="旧标签", text=text, updated=version)
        self.post(alice, "deleteNote", 409, id=key, updated=version)
        self.post(bob, "note", 404, id=key, title="其他用户", text="错误")
        self.post(bob, "deleteNote", 404, id=key)
        self.post(bob, "deleteComment", 404, qid=qid, id=comment)
        self.post(bob, "comment", 404, qid=qid, id=comment, text="其他记录")
        self.assertEqual(self.request(cookie=bob[1])["questions"], {})
        self.assertEqual(self.request(cookie=bob[1])["notes"], [])
        self.assertEqual(self.request(cookie=alice[1])["notes"][0]["title"], "新标题")
        self.assertEqual(self.post(alice, "deleteNote", id=key)["notes"], [])
        self.assertEqual(self.post(alice, "deleteComment", qid=qid, id=comment)["question"]["comments"], [])

    def test_reject_invalid_requests(self):
        auth = self.register()
        qid = "2025-01"
        body = dict(userId=auth[0], action="answer", qid=qid, option="B")
        self.request(status=401)
        self.request(body, status=401)
        self.request(body, cookie=auth[1], origin="https://example.net", status=403)
        self.request({**body, "userId": "previous-user"}, cookie=auth[1], status=409)
        self.post(auth, "answer", 400, qid=qid, correct=True)
        self.post(auth, "answer", 400, qid="2025-23", correct=True)
        self.post(auth, "answer", 400, qid="2025-11", correct="false")
        self.post(auth, "status", 400, qid=qid, status="XX")
        self.post(auth, "collect", 400, qid=qid, book="other", value=True)
        self.post(auth, "collect", 400, qid=qid, book="research", value=1)
        self.post(auth, "note", 400, title="错题本", text="覆盖")
        self.post(auth, "note", 400, title="标题", text="x" * 50001)
        self.post(auth, "note", 400, title="标题", text="\x00")
        self.post(auth, "comment", 400, qid=qid, text="\ud800")
        self.post(auth, "comment", 400, qid=qid, text="x" * 2001)
        self.assertEqual(self.request(cookie=auth[1])["questions"], {})
        self.request({}, cookie=auth[1], route="logout")
        self.request(cookie=auth[1], status=401)

    def test_concurrent_updates_are_scoped_and_serialized(self):
        users = [self.register("同学1"), self.register("同学2")]
        qid = "2025-01"

        def act(i):
            auth = users[i % 2]
            self.post(auth, "answer", qid=qid, option="AB"[i % 2])
            self.post(auth, "comment", qid=qid, text=str(i))

        with ThreadPoolExecutor(max_workers=4) as pool:
            list(pool.map(act, range(12)))
        for i, (_, cookie) in enumerate(users):
            q = self.request(cookie=cookie)["questions"][qid]
            self.assertEqual(len(q["history"]), 1)
            self.assertIs(q["history"][0]["correct"], bool(i))
            self.assertEqual({int(c["text"]) for c in q["comments"]}, set(range(i, 12, 2)))
        with closing(sqlite3.connect(self.path)) as db:
            self.assertEqual(db.execute("PRAGMA foreign_key_check").fetchall(), [])

    def archive(self, auth, value, source="guest"):
        record = {"source": source, "key": "learning", "value": value}
        raw = json.dumps(record, ensure_ascii=False, separators=(",", ":")).encode()
        key = "archive:" + hashlib.sha256(raw).hexdigest()
        self.request(dict(action="write", userId=auth[0], key=key, version=0, value=record),
                     cookie=auth[1], route="cloud")
        return key

    def test_import_guest_is_private_and_idempotent(self):
        alice, bob = self.register("甲"), self.register("乙")
        qid = "2025-11"
        guest = dict(notes=[dict(title="笔记", text="$$x^2$$")],
                     questions={qid: dict(history=[], comments=[dict(text="再看")], research=True)})
        key = self.archive(alice, guest)
        self.post(bob, "importGuest", 400, archive=key)
        self.request(dict(action="importGuest", userId=alice[0], archive=key), cookie=bob[1], status=409)
        self.post(bob, "importGuest", 400, archive=self.archive(bob, guest, "device"))
        self.assertEqual(self.request(cookie=bob[1])["questions"], {})
        self.assertEqual(self.request(cookie=bob[1])["notes"], [])

        self.assertEqual(self.post(alice, "importGuest", archive=key)["imported"], key)
        before = self.request(cookie=alice[1])
        self.assertEqual([n["text"] for n in before["notes"]], ["$$x^2$$"])
        comments = before["questions"][qid]["comments"]
        self.assertEqual([c["text"] for c in comments], ["再看"])
        self.post(alice, "deleteComment", qid=qid, id=comments[0]["id"])
        self.post(alice, "deleteNote", id=before["notes"][0]["id"])
        self.server.accounts = Accounts(self.path, self.origin)
        self.post(alice, "importGuest", archive=key)
        after = self.request(cookie=alice[1])
        self.assertEqual(after["questions"][qid]["comments"], [])
        self.assertEqual(after["notes"], [])
        # Identical content on a second account must have an independent import marker.
        self.assertEqual(self.archive(bob, guest), key)
        self.post(bob, "importGuest", archive=key)
        self.assertTrue(self.request(cookie=bob[1])["questions"][qid]["research"])

    def test_import_guest_merges_history_and_collections(self):
        auth = self.register()
        qid, window = "2025-01", 43_200_000
        start = self.request(cookie=auth[1])["now"] - window - 10000
        second = start + window + 1000
        with patch("learning._time_ms", return_value=start + 1000) as clock:
            self.post(auth, "answer", qid=qid, option="C")
            clock.return_value = second
            self.post(auth, "answer", qid=qid, option="D")
            self.post(auth, "status", qid=qid, status="memory")
            self.post(auth, "collect", qid=qid, book="wrong", value=True)
            self.post(auth, "comment", qid=qid, text="云端")
            self.post(auth, "note", title="原笔记", text="原文")
        guest = {
            "notes": [dict(title="原笔记", text="原文"), dict(title="新笔记", text="新内容")],
            "questions": {
                qid: dict(history=[
                    dict(start=start, updated=start, option="B", correct=True),
                    dict(start=second + 500, updated=second + 900, option="B", correct=False),
                ], status="unknown", comments=[dict(text="访客")], research=True),
                "2025-11": dict(history=[dict(start=start, updated=start, correct=False, option=None)],
                                pendingUntil=start + 5000, comments=[]),
            },
        }
        key = self.archive(auth, guest)
        self.post(auth, "importGuest", archive=key)
        self.post(auth, "importGuest", archive=key)
        snapshot = self.request(cookie=auth[1])
        q = snapshot["questions"][qid]
        self.assertEqual(q["history"], [
            dict(start=start, updated=start + 1000, option="C", correct=False),
            dict(start=second, updated=second + 900, option="B", correct=True),
        ])
        self.assertEqual(q["status"], "memory")
        self.assertTrue(q["wrong"] and q["research"])
        self.assertEqual(snapshot["questions"]["2025-11"]["status"], "unknown")
        self.assertCountEqual([c["text"] for c in q["comments"]], ["访客", "云端"])
        self.assertCountEqual([n["title"] for n in snapshot["notes"]], ["原笔记", "新笔记"])

    def test_import_guest_rolls_back_partial_writes(self):
        auth = self.register()
        self.post(auth, "answer", qid="2025-01", option="B")
        self.post(auth, "status", qid="2025-01", status="known")
        before = self.request(cookie=auth[1])
        guest = dict(notes=[dict(title="新内容", text="笔记")], questions={
            "2025-01": dict(history=[], comments=[dict(text="评论")], wrong=True),
            "2025-11": dict(history=[dict(start=100, updated=99, correct=True)], comments=[]),
        })
        key = self.archive(auth, guest)
        self.post(auth, "importGuest", 400, archive=key)
        after = self.request(cookie=auth[1])
        self.assertEqual(after["questions"], before["questions"])
        self.assertEqual(after["notes"], before["notes"])
        self.post(auth, "importGuest", 400, archive=key)
        archived = self.request(dict(action="read", userId=auth[0], key=key), cookie=auth[1], route="cloud")
        self.assertEqual(archived["value"]["value"], guest)
