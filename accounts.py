"""Same-origin username/password sessions for the bank's HTTPS service."""
import hashlib
import json
import re
import secrets
import sqlite3
import threading
import time
from collections import OrderedDict, deque
from contextlib import closing
from http.cookies import CookieError, SimpleCookie
from urllib.parse import urlsplit

import cloud
import learning

TTL = 7 * 86400
COOKIE = "__Host-math-session"
INVALID_NAME = re.compile(r"[\x00\r\n\ud800-\udfff]")


def digest(password, salt):
    return hashlib.pbkdf2_hmac("sha256", password.encode(), salt, 600_000)


class Accounts:
    def __init__(self, path, origin):
        self.path = path
        self.origin = origin
        self.limits = OrderedDict()
        self.lock = threading.Lock()
        self.workers = threading.BoundedSemaphore(3)
        with closing(sqlite3.connect(path)) as db:
            # Let readers browse notes while ink saves commit in parallel.
            db.execute("PRAGMA journal_mode=WAL")
            db.execute("PRAGMA foreign_keys=ON")
            db.executescript("""
                CREATE TABLE IF NOT EXISTS users(
                    id TEXT PRIMARY KEY, name TEXT UNIQUE COLLATE NOCASE NOT NULL,
                    salt BLOB NOT NULL, verifier BLOB NOT NULL
                );
                CREATE TABLE IF NOT EXISTS sessions(
                    token BLOB PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id),
                    expires INTEGER NOT NULL
                );
                CREATE INDEX IF NOT EXISTS expiry ON sessions(expires);
            """)
            learning.initialize(db)
            cloud.initialize(db)
            db.executescript("""
                CREATE INDEX IF NOT EXISTS session_owner ON sessions(user_id);
                CREATE INDEX IF NOT EXISTS notes_by_update ON learning_notes(user_id, updated DESC, id);
                CREATE INDEX IF NOT EXISTS comments_by_update ON learning_comments(user_id, updated DESC, id);
            """)

    def allow(self, key, limit):
        now = time.monotonic()
        with self.lock:
            hits = self.limits.setdefault(key, deque())
            self.limits.move_to_end(key)
            if len(self.limits) > 10000:
                self.limits.popitem(last=False)
            while hits and hits[0] <= now - 300:
                hits.popleft()
            if len(hits) >= limit:
                return False
            hits.append(now)
            return True

    def handle(self, request):
        # Release the SQLite connection (and any WAL handles) before sending
        # the response, even if the client reads the document slowly.
        status, payload, token = self._dispatch(request)
        body = json.dumps(payload, ensure_ascii=False, separators=(",", ":")).encode()
        request.send_response(status)
        request.send_header("Content-Type", "application/json; charset=utf-8")
        request.send_header("Content-Length", str(len(body)))
        if token is not None:
            age = TTL if token else 0
            request.send_header("Set-Cookie",
                f"{COOKIE}={token}; Path=/; Max-Age={age}; Secure; HttpOnly; SameSite=Lax")
        request.end_headers()
        try:
            request.wfile.write(body)
        except ConnectionError:
            # Navigation can close a pending request after its commit.
            request.close_connection = True

    def _dispatch(self, request):
        route = urlsplit(request.path).path
        is_learning = route == "/api/learning"
        is_cloud = route == "/api/cloud"

        def reply(status, user=None, error=None, token=None, payload=None):
            if payload is None:
                payload = {"error": error} if error else {"user": user}
            return status, payload, token

        peer = request.client_address[0]
        if self.origin.startswith("https://"):
            if peer != "127.0.0.1" or request.headers.get("X-Forwarded-Proto") != "https":
                return reply(403, error="请通过主站 HTTPS 访问")
            peer = request.headers.get("X-Forwarded-For", peer).split(",")[-1].strip()
        cookies = SimpleCookie()
        try:
            cookies.load(request.headers.get("Cookie", ""))
        except CookieError:
            pass
        old = cookies[COOKIE].value if COOKIE in cookies else ""
        key = hashlib.sha256(old.encode()).digest()
        now = int(time.time())
        try:
            with closing(sqlite3.connect(self.path, timeout=10)) as db:
                db.execute("PRAGMA foreign_keys=ON")
                if request.command == "GET" and is_learning:
                    # Practice and review never render notebook bodies.
                    include_notes = urlsplit(request.path).query != "view=questions"
                    return reply(200, payload=learning.handle(db, key, None, request.directory,
                                                              include_notes=include_notes))
                if request.command == "GET" and route == "/api/session":
                    row = db.execute("""SELECT id, name FROM users JOIN sessions ON id=user_id
                                        WHERE token=? AND expires>?""", (key, now)).fetchone()
                    return reply(200, dict(zip(("id", "name"), row)) if row else None)
                if request.command != "POST" or route not in (
                        "/api/login", "/api/register", "/api/logout", "/api/learning", "/api/cloud"):
                    return reply(404, error="接口不存在")
                if (request.headers.get("Origin") != self.origin or
                        request.headers.get_content_type() != "application/json"):
                    return reply(403, error="请从本站提交")
                try:
                    size = int(request.headers.get("Content-Length", "0"))
                    limit = learning.MAX_REQUEST_BYTES if is_learning else 4096
                    if is_cloud:
                        limit = cloud.MAX_REQUEST_BYTES
                        if size > limit:
                            return reply(413, error="单份云端文档不能超过 16 MiB")
                        # Reject unauthenticated uploads before reading a potentially large body.
                        # Recheck in the transaction after the request body has arrived.
                        cloud.session_user(db, key)
                    if not 0 < size <= limit:
                        raise ValueError
                    raw = request.rfile.read(size)
                    if len(raw) != size:
                        raise ValueError
                    data = json.loads(raw)
                    del raw
                    if not isinstance(data, dict):
                        raise ValueError
                except (ValueError, RecursionError):
                    return reply(400, error="请求格式错误")
                if is_cloud:
                    return reply(200, payload=cloud.handle(db, key, data))
                if is_learning:
                    return reply(200, payload=learning.handle(db, key, data, request.directory))
                if route == "/api/logout":
                    with db:
                        db.execute("DELETE FROM sessions WHERE token=?", (key,))
                    return reply(200, token="")
                name, password = data.get("name"), data.get("password")
                if not isinstance(name, str) or not name.strip():
                    return reply(400, error="请输入用户名")
                if INVALID_NAME.search(name):
                    return reply(400, error="请使用单行用户名")
                name = name.strip()
                if (not isinstance(password, str) or len(password) < 7
                        or not password.strip() or re.search(r"[\ud800-\udfff]", password)):
                    return reply(400, error="密码至少 7 个字符，不能全为空格")
                register = route == "/api/register"
                if (not self.allow((peer, route), 6 if register else 30)
                        or not self.allow((peer, name.lower(), route), 8)
                        or not self.workers.acquire(blocking=False)):
                    return reply(429, error="请求频繁，请稍后重试")
                try:
                    row = db.execute("SELECT id,name,salt,verifier FROM users WHERE name=?", (name,)).fetchone()
                    salt = secrets.token_bytes(16) if register or not row else row[2]
                    verifier = digest(password, salt)
                finally:
                    self.workers.release()
                if register:
                    uid = secrets.token_hex(16)
                elif not row or not secrets.compare_digest(row[3], verifier):
                    return reply(401, error="用户名或密码错误")
                else:
                    uid, name = row[:2]
                token = secrets.token_urlsafe(32)
                with db:
                    if register:
                        db.execute("INSERT INTO users VALUES (?,?,?,?)", (uid, name, salt, verifier))
                    db.execute("DELETE FROM sessions WHERE expires<=? OR token=?", (now, key))
                    db.execute("INSERT INTO sessions VALUES (?,?,?)",
                               (hashlib.sha256(token.encode()).digest(), uid, now + TTL))
                return reply(200, {"id": uid, "name": name}, token=token)
        except (learning.LearningError, cloud.CloudError) as exc:
            return reply(exc.status, error=str(exc))
        except sqlite3.IntegrityError:
            if is_learning or is_cloud:
                return reply(409, error="数据冲突，请刷新后重试")
            return reply(409, error="该用户名已被使用")
        except sqlite3.Error:
            return reply(503, error="账号服务暂时不可用")
