"""Starts the real server as a subprocess over stdio (exactly how Claude launches it) and
checks it answers, which also proves nothing stray is printed to stdout."""

import asyncio
import json
import sys

from mcp import Client
from mcp.client.stdio import StdioServerParameters

from .test_tools import TOKEN, FakeBridge


def test_server_lists_tools_and_calls_one_over_stdio(tmp_path):
    fake = FakeBridge()
    (tmp_path / "config.json").write_text(
        json.dumps({"token": TOKEN, "port": fake.port, "allow_eval": False}), encoding="utf-8"
    )
    params = StdioServerParameters(
        command=sys.executable,
        args=["-m", "dreamweaver_mcp"],
        env={"DREAMWEAVER_MCP_HOME": str(tmp_path)},
    )

    async def go():
        async with Client(params) as client:
            tools = await client.list_tools()
            names = {t.name for t in tools.tools}
            result = await client.call_tool("dw_status", {})
            return names, result

    try:
        names, result = asyncio.run(go())
    finally:
        fake.stop()
    assert "dw_status" in names and "dw_put" in names
    assert "dw_eval" not in names  # allow_eval is false
    assert not result.is_error
    assert fake.calls == [("status", {})]
