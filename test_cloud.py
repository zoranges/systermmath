"""Exercise the authenticated document API with a temporary SQLite database."""
import json
import secrets
import sqlite3
import tempfile
import threading
import unittest
from concurrent.futures import ThreadPoolExecutor
from contextlib import closing
from http.client import HTTPConnection
from pathlib import Path
from unittest.mock import patch

import cloud
from server import Accounts, ThreadingHTTPServer
from test_accounts import Handler


class CloudTests(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.path = Path(tmp.name) / "db"
        self.server = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
        self.addCleanup(self.server.server_close)
        self.origin = f"http://127.0.0.1:{self.server.server_port}"
        self.server.accounts = Accounts(self.path, self.origin)
        threading.Thread(target=self.server.serve_forever, args=(.05,), daemon=True).start()
        self.addCleanup(self.server.shutdown)
        self.uid, self.cookie = self.register("甲")

    def request(self, data, *, route="cloud", cookie=None, origin=None, status=200):
        headers = {"Origin": origin or self.origin, "Content-Type": "application/json",
                   "Cookie": cookie if cookie is not None else self.cookie}
        with closing(HTTPConnection(*self.server.server_address, timeout=10)) as conn:
            conn.request("POST", "/api/" + route, json.dumps(data), headers)
            response = conn.getresponse()
            payload = json.loads(response.read())
            self.assertEqual(response.getheader("Cache-Control"), "no-store")
            if status is None:
                return response.status
            self.assertEqual(response.status, status)
            if status >= 400:
                self.assertIsInstance(payload["error"], str)
            if route == "register":
                return payload["user"]["id"], response.getheader("Set-Cookie").split(";")[0]
            return payload

    def register(self, name):
        return self.request({"name": name, "password": secrets.token_urlsafe(18)}, route="register", cookie="")

    def call(self, action, expected=200, **data):
        return self.request(dict(action=action, userId=self.uid, **data), status=expected)

    def test_revision_history_and_prefix(self):
        key = "draft:2025-01"
        self.assertEqual(self.call("read", key=key), dict(key=key, version=0, value=None))
        draft = [{"height": 625, "strokes": [{"points": [[15, 36], [32, 48]]}]}]
        self.assertEqual(self.call("write", key=key, value=draft, version=0), dict(key=key, version=1))
        self.call("write", 409, key=key, value=None, version=0)
        self.call("write", key="review", value=["2025-01"], version=0)
        self.server.accounts = Accounts(self.path, self.origin)
        self.assertEqual(self.call("read", key=key), dict(key=key, version=1, value=draft))
        items = self.call("list", prefix="draft:")["items"]
        self.assertEqual(len(items), 1)
        self.assertEqual(set(items[0]), {"key", "version", "updated", "size"})
        self.assertEqual(items[0]["key"], key)
        self.assertGreater(items[0]["size"], 0)
        self.assertEqual(self.call("write", key=key, version=1, value=None)["version"], 2)
        self.assertEqual(self.call("read", key=key), dict(key=key, version=2, value=None))
        self.assertEqual(self.call("list", prefix="draft:")["items"], [])
        self.call("write", 409, key=key, value=draft, version=0)
        self.assertEqual(self.call("write", key=key, value=[], version=2)["version"], 3)
        self.assertGreater(self.call("list", prefix="draft:")["items"][0]["updated"], items[0]["updated"])

    def test_ownership_origin_and_expiry(self):
        other_id, other_cookie = self.register("乙")
        self.call("write", key="ink", value=["甲"], version=0)
        read = dict(action="read", userId=self.uid, key="ink")
        self.request(read, cookie="", status=401)
        self.request(read, cookie=other_cookie, status=409)
        self.request(read, origin="https://example.org", status=403)
        self.request({**read, "action": "write", "version": 1, "value": None},
                     cookie=other_cookie, status=409)
        self.assertIsNone(self.request({**read, "userId": other_id}, cookie=other_cookie)["value"])
        self.assertEqual(self.request(dict(action="list", userId=other_id), cookie=other_cookie)["items"], [])
        self.assertEqual(self.request(read)["value"], ["甲"])
        self.request({}, route="logout")
        self.request(read, status=401)
        with closing(sqlite3.connect(self.path)) as db, db:
            db.execute("UPDATE sessions SET expires=0")
        self.request({**read, "userId": other_id}, cookie=other_cookie, status=401)

    def test_parallel_writers_have_one_winner(self):
        def write(i):
            return self.call("write", None, key="notebook", version=0, value=i)
        with ThreadPoolExecutor(max_workers=4) as pool:
            statuses = list(pool.map(write, range(8)))
        self.assertEqual(statuses.count(200), 1)
        self.assertEqual(statuses.count(409), 7)
        self.assertEqual(self.call("read", key="notebook")["value"], statuses.index(200))

    def test_compression_and_backup(self):
        key = "archive:" + secrets.token_hex(32)
        value = {"source": "guest", "key": "learning",
                 "value": {"questions": {}, "notes": [{"text": "草稿" * 2000}]}}
        self.call("write", key=key, version=0, value=value)
        self.assertEqual(self.call("read", key=key)["value"], value)
        with closing(sqlite3.connect(self.path)) as db, closing(sqlite3.connect(":memory:")) as copy:
            self.assertEqual(db.execute("PRAGMA journal_mode").fetchone()[0], "wal")
            self.assertEqual(db.execute("PRAGMA foreign_key_check").fetchall(), [])
            flag, stored, size = db.execute("SELECT compressed,length(content),size FROM cloud_documents").fetchone()
            self.assertEqual(flag, 1)
            self.assertLess(stored, size)
            db.backup(copy)
            self.assertEqual(cloud.read_value(copy, self.uid, key), value)
            self.assertIsNone(cloud.read_value(copy, "other", key))
            with db:
                db.execute("UPDATE cloud_documents SET content=?", (b"broken",))
        self.call("read", 503, key=key)

    def test_limits_and_input(self):
        for key in ("", "archive:old", "draft:bad", "users", 1, {}, "ink\n"):
            self.call("read", 400, key=key)
        for version in (-1, True, 1.5, None, "0"):
            self.call("write", 400, key="review", version=version, value="x")
        self.call("write", 400, key="ink", version=0)
        self.call("write", 400, key="ink", value="\ud800", version=0)
        self.call("write", 400, key="ink", value=float("nan"), version=0)
        self.call("list", 400, prefix="%")
        self.call("unknown", 400)
        with patch.object(cloud, "DOCUMENT_LIMIT", 9), patch.object(cloud, "ACCOUNT_LIMIT", 11):
            self.call("write", 413, key="legacy", value="云端备份", version=0)
            self.call("write", key="legacy", value="123456", version=0)
            self.call("write", 413, key="review", value="12", version=0)
            self.call("write", key="legacy", value="12", version=1)
            self.call("write", key="review", value="12", version=0)
        with patch.object(cloud, "KEY_LIMIT", 2):
            self.call("write", key="review", value=None, version=1)
            self.call("write", 413, key="ink", value=[], version=0)
        self.assertEqual(self.call("read", key="legacy")["value"], "12")
