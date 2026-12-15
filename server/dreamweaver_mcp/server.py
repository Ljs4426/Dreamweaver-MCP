"""The MCP server: one tool per Dreamweaver operation, all named dw_*.

Claude (Claude Code or the Claude desktop app) starts this program and talks to it over
stdio. Each tool forwards to the Claude Bridge panel in Dreamweaver (see bridge_client.py).

Reminder for anyone editing this file: never print() to stdout. It would break the MCP
connection. Use `log` (goes to stderr and the log file).
"""

import asyncio
import logging
import sys
from logging.handlers import RotatingFileHandler

from mcp.server.mcpserver import MCPServer
from mcp_types import ToolAnnotations

from .bridge_client import BridgeError, call_bridge, config_dir, load_config

log = logging.getLogger("dreamweaver_mcp")


def setup_logging() -> None:
    """Log to stderr and to %APPDATA%\\dreamweaver-mcp\\logs\\server.log (never stdout)."""
    fmt = logging.Formatter("%(asctime)s %(levelname)s %(name)s: %(message)s")
    root = logging.getLogger("dreamweaver_mcp")
    root.setLevel(logging.INFO)
    if root.handlers:
        return
    to_stderr = logging.StreamHandler(sys.stderr)
    to_stderr.setFormatter(fmt)
    root.addHandler(to_stderr)
    try:
        logs = config_dir() / "logs"
        logs.mkdir(parents=True, exist_ok=True)
        to_file = RotatingFileHandler(logs / "server.log", maxBytes=500_000, backupCount=2, encoding="utf-8")
        to_file.setFormatter(fmt)
        root.addHandler(to_file)
    except OSError:
        pass  # logging to a file is optional


mcp = MCPServer(
    "dreamweaver",
    instructions=(
        "Controls Adobe Dreamweaver on this computer. Edit page files with your normal file "
        "tools, then call dw_refresh so Dreamweaver picks the changes up. If a tool says "
        "Dreamweaver isn't reachable, ask the user to open Dreamweaver and the Claude Bridge "
        "panel (Window > Extensions). If a call times out, Dreamweaver may be showing a dialog "
        "that needs the user."
    ),
)

# Hints that tell Claude how risky each tool is.
READ_ONLY = ToolAnnotations(read_only_hint=True, destructive_hint=False, idempotent_hint=True, open_world_hint=False)
WRITES = ToolAnnotations(read_only_hint=False, destructive_hint=False, idempotent_hint=True, open_world_hint=False)
UPLOADS = ToolAnnotations(read_only_hint=False, destructive_hint=True, idempotent_hint=True, open_world_hint=True)


async def _run(op: str, args: dict | None = None):
    """Run a bridge call in a worker thread so the server stays responsive."""
    try:
        return await asyncio.to_thread(call_bridge, op, args)
    except BridgeError as exc:
        log.warning("%s failed: %s", op, exc)
        raise ValueError(str(exc)) from None  # becomes a clean error message for Claude


@mcp.tool(name="dw_status", annotations=READ_ONLY)
async def dw_status() -> dict:
    """Report what Dreamweaver is doing right now: its version, the current site (name and
    local folder as a Windows path), and every open document with whether it has unsaved
    changes. Use this first to find out which site and files are open."""
    return await _run("status")


@mcp.tool(name="dw_list_sites", annotations=READ_ONLY)
async def dw_list_sites() -> dict:
    """List the names of all sites defined in Dreamweaver and which one is current."""
    return await _run("list_sites")


@mcp.tool(name="dw_set_site", annotations=WRITES)
async def dw_set_site(name: str) -> dict:
    """Switch Dreamweaver to another defined site, by the exact name from dw_list_sites.
    Use this before dw_update_template_pages or dw_put if the wrong site is current."""
    return await _run("set_site", {"name": name})


@mcp.tool(name="dw_open", annotations=WRITES)
async def dw_open(path: str) -> dict:
    """Open a file in Dreamweaver (or bring it forward). `path` is a normal Windows path,
    for example C:\\sites\\demo\\index.html. To change the file's contents use your normal
    file tools, then call dw_refresh."""
    return await _run("open", {"path": path})


@mcp.tool(name="dw_get_source", annotations=READ_ONLY)
async def dw_get_source(path: str | None = None) -> dict:
    """Read a document's HTML from Dreamweaver itself, including edits the user has not saved
    yet. The file must already be open (use dw_open). Leave `path` empty for the active
    document. Dreamweaver may format the HTML slightly differently from the file on disk.
    To read the saved file instead, use your normal file tools."""
    return await _run("get_source", {"path": path} if path else {})


@mcp.tool(name="dw_save", annotations=WRITES)
async def dw_save(path: str | None = None, all: bool = False) -> dict:
    """Save an open document (give `path`) or every open document with unsaved changes
    (set all=true). Only affects documents already open in Dreamweaver."""
    if not path and not all:
        raise ValueError("Give a path, or set all=true to save every open document.")
    return await _run("save", {"all": True} if all else {"path": path})


@mcp.tool(name="dw_close", annotations=WRITES)
async def dw_close(path: str) -> dict:
    """Close an open document. Refuses if the document has unsaved changes (save it first
    with dw_save), because Dreamweaver would otherwise show a dialog and freeze."""
    return await _run("close", {"path": path})


@mcp.tool(name="dw_refresh", annotations=WRITES)
async def dw_refresh() -> dict:
    """Make Dreamweaver pick up files that changed on disk: refreshes the Files panel and
    reloads every open document that has no unsaved changes. Call this after editing
    site files with normal file tools. Documents with unsaved changes are left alone and
    listed in the result."""
    return await _run("refresh")


@mcp.tool(name="dw_update_template_pages", annotations=WRITES)
async def dw_update_template_pages(template_path: str | None = None) -> dict:
    """After a Dreamweaver template (.dwt) changed, push the change into the pages built from
    it. Give `template_path` to update only pages that use that template; leave it empty for
    all template-based pages in the current site. Saves the updated pages."""
    return await _run("update_template_pages", {"template_path": template_path} if template_path else {})


@mcp.tool(name="dw_put", annotations=UPLOADS)
async def dw_put(paths: list[str], confirm: bool = False) -> dict:
    """Upload files to the site's remote server using the server settings Dreamweaver has
    saved for the current site. This changes a live server, so ASK THE USER FIRST: tell
    them which files will be uploaded, and only call again with confirm=true after they
    agree. Without confirm=true nothing is uploaded."""
    if not confirm:
        raise ValueError(
            "Not uploaded. Uploading changes a remote server: ask the user to approve these "
            f"{len(paths)} file(s), then call dw_put again with confirm=true."
        )
    return await _run("put", {"paths": paths})


def register_eval_if_enabled() -> None:
    """dw_eval runs raw Dreamweaver JavaScript, so it only exists if config.json says
    allow_eval is true. (The bridge also refuses it independently.)"""
    try:
        enabled = load_config().get("allow_eval") is True
    except BridgeError:
        return

    if enabled:
        @mcp.tool(name="dw_eval", annotations=UPLOADS)
        async def dw_eval(code: str) -> dict:
            """Run raw JavaScript inside Dreamweaver (advanced, for debugging). Can do
            anything Dreamweaver can do, so ask the user before using it."""
            return await _run("eval", {"code": code})


def main() -> None:
    setup_logging()
    register_eval_if_enabled()
    log.info("starting dreamweaver MCP server (stdio)")
    mcp.run(transport="stdio")


if __name__ == "__main__":
    main()
