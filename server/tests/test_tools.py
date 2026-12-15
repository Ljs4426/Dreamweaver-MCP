"""Tests that run WITHOUT Dreamweaver, using a fake bridge (a tiny local web server)."""

import asyncio
import json
import threading
from http.server import BaseHTTPRequestHandler, HTTPServer

import pytest

from dreamweaver_mcp import bridge_client, server

TOKEN = "test-token-123"


class FakeBridge:
    """Pretends to be the Claude Bridge panel. Records every call it receives."""

    def __init__(self):
        self.calls = []
        self.reply = {"ok": True, "result": {"hello": "world"}}
        self.status_code = 200
        outer = self

        class Handler(BaseHTTPRequestHandler):
            def do_POST(self):
                body = json.loads(self.rfile.read(int(self.headers["Content-Length"])))
                if body.get("token") != TOKEN:
                    self._send(401, {"ok": False, "error": "bad token"})
                    return
                outer.calls.append((body["op"], body["args"]))
                self._send(outer.status_code, outer.reply)

            def _send(self, code, obj):
                data = json.dumps(obj).encode()
                self.send_response(code)
                self.send_header("Content-Type", "application/json")
                self.send_header("Content-Length", str(len(data)))
                self.end_headers()
                self.wfile.write(data)

            def log_message(self, *args):  # keep test output quiet
                pass

        self.httpd = HTTPServer(("127.0.0.1", 0), Handler)
        self.port = self.httpd.server_address[1]
        threading.Thread(target=self.httpd.serve_forever, daemon=True).start()

    def stop(self):
        self.httpd.shutdown()


@pytest.fixture
def bridge(tmp_path, monkeypatch):
    fake = FakeBridge()
    monkeypatch.setenv("DREAMWEAVER_MCP_HOME", str(tmp_path))
    (tmp_path / "config.json").write_text(
        json.dumps({"token": TOKEN, "port": fake.port, "allow_eval": False}), encoding="utf-8"
    )
    yield fake
    fake.stop()


def run(coro):
    return asyncio.run(coro)


def test_status_forwards_to_bridge(bridge):
    assert run(server.dw_status()) == {"hello": "world"}
    assert bridge.calls == [("status", {})]


def test_open_passes_windows_path_unchanged(bridge):
    run(server.dw_open(r"C:\sites\my site\index.html"))
    assert bridge.calls == [("open", {"path": r"C:\sites\my site\index.html"})]


def test_get_source_without_path_sends_no_args(bridge):
    run(server.dw_get_source())
    assert bridge.calls == [("get_source", {})]


def test_save_needs_path_or_all(bridge):
    with pytest.raises(ValueError):
        run(server.dw_save())
    run(server.dw_save(all=True))
    assert bridge.calls == [("save", {"all": True})]


def test_put_refuses_without_confirm(bridge):
    with pytest.raises(ValueError, match="confirm=true"):
        run(server.dw_put([r"C:\x\a.html"]))
    assert bridge.calls == []  # nothing reached Dreamweaver


def test_put_with_confirm_uploads(bridge):
    run(server.dw_put([r"C:\x\a.html"], confirm=True))
    assert bridge.calls == [("put", {"paths": [r"C:\x\a.html"]})]


def test_bridge_error_message_is_passed_on(bridge):
    bridge.reply = {"ok": False, "error": "File not found: C:\\nope.html"}
    with pytest.raises(ValueError, match="File not found"):
        run(server.dw_open(r"C:\nope.html"))


def test_wrong_token_gives_helpful_message(bridge, tmp_path):
    (tmp_path / "config.json").write_text(
        json.dumps({"token": "different", "port": bridge.port}), encoding="utf-8"
    )
    with pytest.raises(ValueError, match="token"):
        run(server.dw_status())


def test_dreamweaver_not_running(tmp_path, monkeypatch):
    monkeypatch.setenv("DREAMWEAVER_MCP_HOME", str(tmp_path))
    # Port 9 is never listening, so the connection is refused.
    (tmp_path / "config.json").write_text(json.dumps({"token": TOKEN, "port": 9}), encoding="utf-8")
    with pytest.raises(ValueError, match="Open Dreamweaver"):
        run(server.dw_status())


def test_missing_config_tells_user_to_install(tmp_path, monkeypatch):
    monkeypatch.setenv("DREAMWEAVER_MCP_HOME", str(tmp_path))
    with pytest.raises(ValueError, match="install.ps1"):
        run(server.dw_status())


def test_all_tools_are_named_dw(bridge):
    names = {t.name for t in run(server.mcp.list_tools())}
    expected = {
        "dw_status", "dw_list_sites", "dw_set_site", "dw_open", "dw_get_source", "dw_save",
        "dw_close", "dw_refresh", "dw_update_template_pages", "dw_put",
    }
    assert expected <= names
    assert all(n.startswith("dw_") for n in names)


def test_put_is_marked_destructive(bridge):
    tools = {t.name: t for t in run(server.mcp.list_tools())}
    assert tools["dw_put"].annotations.destructive_hint is True
    assert tools["dw_status"].annotations.read_only_hint is True
