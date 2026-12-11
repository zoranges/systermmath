"""Run with python -m unittest test_accounts."""
import json
import secrets
import sqlite3
import tempfile
import threading
import unittest
from http.client import HTTPConnection
from pathlib import Path
from server import Accounts, BankHandler, ThreadingHTTPServer


class Handler(BankHandler):
    def log_message(self, *args):
        pass


class AccountTest(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.server = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
        self.addCleanup(self.server.server_close)
        self.origin = "https://zoranges.xyz"
        self.path = Path(tmp.name) / "db"
        self.server.accounts = Accounts(self.path, self.origin)
        threading.Thread(target=self.server.serve_forever, daemon=True).start()
        self.addCleanup(self.server.shutdown)
        self.data = {"name": "test_user", "password": secrets.token_urlsafe(24)}

    def call(self, action, expected, data=None, cookie="", **headers):
        client = HTTPConnection(*self.server.server_address, timeout=5)
        base = {"Origin": self.origin, "X-Forwarded-Proto": "https",
                "Content-Type": "application/json", "Cookie": cookie}
        client.request("GET" if data is None else "POST", "/api/" + action,
                       None if data is None else json.dumps(data), {**base, **headers})
        res = client.getresponse()
        payload = json.loads(res.read())
        client.close()
        self.assertEqual(res.status, expected)
        self.assertEqual(res.getheader("Cache-Control"), "no-store")
        return payload.get("user"), res.getheader("Set-Cookie", "")

    def test_sessions(self):
        user, header = self.call("register", 200, self.data)
        for field in ("Secure", "HttpOnly", "SameSite=Lax"):
            self.assertIn(field, header)
        cookie = header.split(";")[0]
        self.assertEqual(self.call("session", 200, cookie=cookie)[0], user)
        self.call("register", 409, {**self.data, "name": "TEST_USER"})
        self.call("login", 401, {**self.data, "password": secrets.token_urlsafe(24)})
        self.call("logout", 200, {}, cookie)
        self.assertIsNone(self.call("session", 200, cookie=cookie)[0])
        logged, header = self.call("login", 200, self.data)
        self.assertEqual(logged, user)
        db = sqlite3.connect(self.path)
        self.addCleanup(db.close)
        with db:
            db.execute("UPDATE sessions SET expires=0")
        self.assertIsNone(self.call("session", 200, cookie=header.split(";")[0])[0])

    def test_registration_rules(self):
        password = self.data["password"][:7]
        self.call("register", 400, {"name": "林", "password": password[:6]})
        for name in ("林", "小鸟 🐦 @山顶!", "a.long.name+notebook@example.com"):
            data = {"name": name, "password": password}
            user, _ = self.call("register", 200, data)
            self.assertEqual(user["name"], name)
            self.assertEqual(self.call("login", 200, data)[0], user)
        self.call("register", 409, {"name": " 林 ", "password": password})

    def test_input_and_origin(self):
        self.call("register", 403, self.data, Origin="https://example.org")
        self.call("register", 403, self.data, **{"X-Forwarded-Proto": "http"})
        self.call("register", 400, {**self.data, "password": "short"})
        self.call("register", 400, {**self.data, "name": " "})
        for _ in range(6):
            self.server.accounts.allow(("127.0.0.1", "/api/register"), 6)
        self.call("register", 429, self.data)
