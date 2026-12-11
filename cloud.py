"""Versioned, account-owned JSON documents. Versions survive clears."""
import gzip
import io
import json
import re
import time
import zlib

DOCUMENT_LIMIT = 16 * 1024 * 1024
MAX_REQUEST_BYTES = DOCUMENT_LIMIT + 4096  # document plus its JSON envelope
ACCOUNT_LIMIT = 256 * 1024 * 1024
KEY_LIMIT = 4096  # bound metadata, including tombstones
KEY = re.compile(r"ink|notebook|review|legacy|draft:20(?:[01][0-9]|2[0-5])-(?:0[1-9]|[1-9][0-9])|archive:[a-f0-9]{64}")


class CloudError(Exception):
    def __init__(self, message, status=400):
        super().__init__(message)
        self.status = status


def initialize(db):
    db.executescript("""
        CREATE TABLE IF NOT EXISTS cloud_documents (
            user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
            key TEXT NOT NULL,
            version INTEGER NOT NULL CHECK (version > 0),
            updated INTEGER NOT NULL,
            size INTEGER NOT NULL CHECK (size >= 0),
            compressed INTEGER NOT NULL CHECK (compressed IN (0, 1)),
            content BLOB,
            CHECK ((size=0) = (content IS NULL)),
            PRIMARY KEY (user_id, key)
        );
        -- List and quota queries can read metadata without loading drawings.
        CREATE INDEX IF NOT EXISTS cloud_metadata
            ON cloud_documents(user_id, key, size, version, updated);
    """)


def session_user(db, token):
    row = db.execute("SELECT user_id FROM sessions WHERE token=? AND expires>?",
                     (token, int(time.time()))).fetchone()
    if not row:
        raise CloudError("请登录后重试", 401)
    return row[0]


def _encode(value):
    if value is None:
        return 0, 0, None
    try:
        raw = json.dumps(value, ensure_ascii=False, allow_nan=False, separators=(",", ":")).encode()
    except (ValueError, RecursionError):
        raise CloudError("文档格式无效")
    size = len(raw)
    if size > DOCUMENT_LIMIT:
        raise CloudError("单份云端文档不能超过 16 MiB", 413)
    if size >= 1024:
        packed = gzip.compress(raw, compresslevel=3, mtime=0)
        if len(packed) < size:
            return size, 1, packed
    return size, 0, raw


def _read(db, uid, key):
    row = db.execute("""SELECT version, size, compressed, content FROM cloud_documents
                        WHERE user_id=? AND key=?""", (uid, key)).fetchone()
    if row is None:
        return 0, None
    version, size, packed, content = row
    if content is None:
        return version, None
    try:
        if not 0 < size <= DOCUMENT_LIMIT:
            raise ValueError
        if packed:
            with gzip.GzipFile(fileobj=io.BytesIO(content), mode="rb") as stream:
                content = stream.read(size + 1)
        if len(content) != size:
            raise ValueError
        return version, json.loads(content)
    except (EOFError, OSError, ValueError, zlib.error, RecursionError):
        raise CloudError("无法读取云端文档，请稍后重试", 503)


def read_value(db, uid, key):
    """Read within the caller's authenticated transaction, e.g. during migration."""
    return _read(db, uid, key)[1]


def _list(db, uid, prefix):
    if not isinstance(prefix, str) or not re.fullmatch("[a-z0-9:-]{0,72}", prefix):
        raise CloudError("文档前缀无效")
    # All valid keys sort below '~' in SQLite's default binary collation.
    rows = db.execute("""SELECT key, version, updated, size FROM cloud_documents
                         WHERE user_id=? AND key>=? AND key<? AND size>0 ORDER BY key""",
                      (uid, prefix, prefix + "~"))
    return {"items": [dict(key=k, version=v, updated=t, size=s) for k, v, t, s in rows]}


def _write(db, uid, key, expected, document):
    row = db.execute("""SELECT version, updated, size FROM cloud_documents
                        WHERE user_id=? AND key=?""", (uid, key)).fetchone()
    version, updated, previous_size = row or (0, 0, 0)
    if expected != version:
        raise CloudError("其他页面已更新该文档，请保留当前内容并重新加载", 409)
    size, packed, content = document
    if not row or size > previous_size:
        count, used = db.execute("""SELECT count(*), coalesce(sum(size), 0) FROM cloud_documents
                                    WHERE user_id=?""", (uid,)).fetchone()
        if not row and count >= KEY_LIMIT:
            raise CloudError("已达到云端文档数量上限", 413)
        if used - previous_size + size > ACCOUNT_LIMIT:
            raise CloudError("账号的云端文档总量不能超过 256 MiB", 413)
    updated = max(updated + 1, time.time_ns() // 1_000_000)
    db.execute("""INSERT INTO cloud_documents(user_id, key, version, updated, size, compressed, content)
                  VALUES (?,?,?,?,?,?,?)
                  ON CONFLICT(user_id, key) DO UPDATE SET version=excluded.version,
                    updated=excluded.updated, size=excluded.size,
                    compressed=excluded.compressed, content=excluded.content""",
               (uid, key, version + 1, updated, size, packed, content))
    return {"key": key, "version": version + 1}


def handle(db, token, data):
    action, key = data.get("action"), data.get("key")
    if action not in ("read", "write", "list"):
        raise CloudError("操作无效")
    if action != "list" and (not isinstance(key, str) or not KEY.fullmatch(key)):
        raise CloudError("文档编号无效")
    if action == "write":
        version = data.get("version")
        if "value" not in data or type(version) is not int or not 0 <= version < 2**53 - 1:
            raise CloudError("请提供文档内容和有效版本号")
        # Serializing and compressing a long stroke list should not hold the write lock.
        document = _encode(data["value"])

    with db:
        db.execute("BEGIN IMMEDIATE" if action == "write" else "BEGIN")
        uid = session_user(db, token)
        if uid != data.get("userId"):
            raise CloudError("登录账号已变更，请刷新页面", 409)
        if action == "list":
            return _list(db, uid, data.get("prefix", ""))
        if action == "read":
            version, value = _read(db, uid, key)
            return {"key": key, "version": version, "value": value}
        return _write(db, uid, key, version, document)
