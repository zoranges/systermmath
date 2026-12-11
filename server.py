"""Serve the versioned static Math I question bank."""

import argparse
import hashlib
import os
import re
import sys
from datetime import datetime, timezone
from email.utils import parsedate_to_datetime
from functools import lru_cache, partial
from http import HTTPStatus
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import urlsplit


# The production interpreter runs in isolated mode (-I).
sys.path.insert(0, str(Path(__file__).resolve().parent))
from accounts import Accounts

GZIP_PATHS = {
    "/app.js",
    "/assets/katex/katex.min.css",
    "/assets/vendor/three.module.min.js",
    "/bank.json",
    "/catalog.json",
    "/index.json",
    "/styles.css",
}
YEAR_PATH = re.compile(r"/(?:questions|practice|derivations)/[0-9]{4}\.json")
PAPER_PATH = re.compile(r"/papers/[0-9]{4}\.json")


def supports_gzip(path):
    return (
        path in GZIP_PATHS
        or YEAR_PATH.fullmatch(path) is not None
        or PAPER_PATH.fullmatch(path) is not None
    )


@lru_cache(maxsize=128)
def content_version(path, mtime_ns, size):
    # Include file metadata in the cache key for in-place local rebuilds.
    return hashlib.sha256(path.read_bytes()).hexdigest()[:20]


class BankHandler(SimpleHTTPRequestHandler):
    extensions_map = {
        **SimpleHTTPRequestHandler.extensions_map,
        ".css": "text/css; charset=utf-8",
        ".js": "text/javascript; charset=utf-8",
        ".json": "application/json; charset=utf-8",
        ".svg": "image/svg+xml",
        ".woff2": "font/woff2",
    }

    def do_GET(self):
        if urlsplit(self.path).path.startswith("/api/"):
            return self.server.accounts.handle(self)
        return super().do_GET()

    def do_POST(self):
        self.connection.settimeout(10)
        self.server.accounts.handle(self)

    def end_headers(self):
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("Referrer-Policy", "no-referrer")
        self.send_header(
            "Content-Security-Policy",
            "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; "
            "img-src 'self'; font-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'",
        )
        path = urlsplit(self.path).path
        if supports_gzip(path):
            self.send_header("Vary", "Accept-Encoding")
        cache = "public, max-age=3600" if path.startswith(("/images/", "/assets/")) else "no-cache"
        query = urlsplit(self.path).query
        if path.endswith(".json") and supports_gzip(path) and re.fullmatch(r"v=[0-9a-f]{20}", query):
            source = Path(self.translate_path(path))
            if source.is_file():
                info = source.stat()
                if query[2:] == content_version(source, info.st_mtime_ns, info.st_size):
                    cache = "public, max-age=31536000, immutable"
        if path.startswith("/api/"):
            cache = "no-store"
        self.send_header("Cache-Control", cache)
        super().end_headers()

    def list_directory(self, path):
        self.send_error(404)
        return None

    def send_head(self):
        path = urlsplit(self.path).path
        translated_path = self.translate_path(self.path)
        if translated_path.rstrip("/\\").lower().endswith(".gz"):
            self.send_error(HTTPStatus.NOT_FOUND)
            return None
        if not supports_gzip(path) or not self.accepts_gzip():
            return super().send_head()
        if not Path(translated_path).is_file():
            return super().send_head()
        try:
            source = open(translated_path + ".gz", "rb")
        except OSError:
            return super().send_head()

        try:
            info = os.fstat(source.fileno())
            last_modified = self.date_time_string(info.st_mtime)
            if self.unmodified_since(info.st_mtime):
                self.send_response(HTTPStatus.NOT_MODIFIED)
                self.send_header("Last-Modified", last_modified)
                self.end_headers()
                source.close()
                return None

            self.send_response(HTTPStatus.OK)
            self.send_header("Content-Type", self.guess_type(translated_path))
            self.send_header("Content-Encoding", "gzip")
            self.send_header("Content-Length", str(info.st_size))
            self.send_header("Last-Modified", last_modified)
            self.end_headers()
        except Exception:
            source.close()
            raise
        return source

    def unmodified_since(self, file_mtime):
        since = self.headers.get("If-Modified-Since")
        if not since or "If-None-Match" in self.headers:
            return False
        try:
            since = parsedate_to_datetime(since)
        except (TypeError, IndexError, OverflowError, ValueError):
            return False
        if since.tzinfo is None:
            since = since.replace(tzinfo=timezone.utc)
        modified = datetime.fromtimestamp(file_mtime, timezone.utc).replace(microsecond=0)
        return modified <= since

    def accepts_gzip(self):
        encodings = self.headers.get("Accept-Encoding", "").lower().split(",")
        for entry in encodings:
            name, _, parameters = entry.partition(";")
            if name.strip() == "gzip":
                weight = parameters.replace(" ", "").removeprefix("q=")
                return not parameters or weight not in {"0", "0.0", "0.00", "0.000"}
        return False


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--bind", default="127.0.0.1")
    parser.add_argument("--port", type=int, default=5010)
    parser.add_argument("--directory", type=Path, default=Path(__file__).with_name("site"))
    parser.add_argument("--state", type=Path, default=Path(os.getenv("STATE_DIRECTORY", ".bank-state")))
    parser.add_argument("--origin", default=os.getenv("BANK_ORIGIN"))
    args = parser.parse_args()
    public = args.directory.resolve()
    if not (public / "index.html").is_file() or not any(
        (public / name).is_file() for name in ("catalog.json", "bank.json")
    ):
        parser.error("Site directory must contain index.html and either catalog.json or bank.json")
    state = args.state.resolve()
    if state == public or public in state.parents:
        parser.error("Keep the account database outside the public site")
    if not args.origin and args.bind not in ("127.0.0.1", "localhost"):
        parser.error("Set BANK_ORIGIN for a public service behind the HTTPS proxy")
    state.mkdir(mode=0o700, parents=True, exist_ok=True)
    handler = partial(BankHandler, directory=str(public))
    with ThreadingHTTPServer((args.bind, args.port), handler) as server:
        origin = args.origin or f"http://{args.bind}:{server.server_port}"
        server.accounts = Accounts(state / "accounts.sqlite3", origin)
        print(f"Serving question bank on {args.bind}:{args.port}", flush=True)
        server.serve_forever()


if __name__ == "__main__":
    main()
