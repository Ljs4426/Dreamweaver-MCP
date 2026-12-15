"""Talks to the Claude Bridge panel inside Dreamweaver.

The panel listens on 127.0.0.1 and accepts  POST /call  with {token, op, args}.
This file reads the shared config (token + port), sends one request, and turns every
failure into a BridgeError with a message that is safe and helpful to show to the user.

IMPORTANT: never print to stdout in this package. Stdout is the MCP channel, so any
stray print() would corrupt it. Log to stderr / the log file only (see logging_setup).
The token is a secret: never log it and never include it in an error message.
"""

import json
import logging
import os
import urllib.error
import urllib.request
from pathlib import Path

log = logging.getLogger("dreamweaver_mcp.bridge")

NOT_RUNNING = (
    "Dreamweaver isn't reachable. Open Dreamweaver (and the Claude Bridge panel "
    "under Window → Extensions), then try again."
)


class BridgeError(Exception):
    """Something went wrong talking to Dreamweaver. str(error) is a user-facing message."""


def config_dir() -> Path:
    """Folder that holds config.json and logs: %APPDATA%\\dreamweaver-mcp on Windows."""
    override = os.environ.get("DREAMWEAVER_MCP_HOME")
    if override:
        return Path(override)
    base = os.environ.get("APPDATA") or str(Path.home() / ".config")
    return Path(base) / "dreamweaver-mcp"


def load_config() -> dict:
    """Read config.json (written by install.ps1). Raises BridgeError if it is missing."""
    path = config_dir() / "config.json"
    try:
        cfg = json.loads(path.read_text(encoding="utf-8-sig"))
    except FileNotFoundError:
        raise BridgeError(
            f"The bridge config file is missing ({path}). Run install.ps1 to create it."
        ) from None
    except (OSError, ValueError) as exc:
        raise BridgeError(f"Could not read the bridge config file ({path}): {exc}") from None
    if not cfg.get("token"):
        raise BridgeError("config.json has no token. Re-run install.ps1.")
    return cfg


def call_bridge(op: str, args: dict | None = None, timeout: float = 30.0):
    """Run one op in Dreamweaver and return its result. Blocking; call from a thread."""
    cfg = load_config()
    url = f"http://127.0.0.1:{int(cfg.get('port', 47821))}/call"
    body = json.dumps({"token": cfg["token"], "op": op, "args": args or {}}).encode("utf-8")
    request = urllib.request.Request(
        url, data=body, method="POST", headers={"Content-Type": "application/json"}
    )
    log.info("bridge call: %s", op)  # note: only the op name is logged, never the token or args
    try:
        with urllib.request.urlopen(request, timeout=timeout) as resp:
            payload = json.loads(resp.read().decode("utf-8"))
    except urllib.error.HTTPError as exc:
        # The bridge answered but refused (bad token, eval off, ...). Show its message.
        try:
            detail = json.loads(exc.read().decode("utf-8")).get("error", "")
        except Exception:  # noqa: BLE001 - any parse problem just means no detail
            detail = ""
        if exc.code == 401:
            raise BridgeError(
                "The bridge rejected the token. The token in config.json doesn't match the one "
                "the Dreamweaver panel loaded. Restart Dreamweaver, or re-run install.ps1."
            ) from None
        raise BridgeError(detail or f"The bridge returned HTTP {exc.code}.") from None
    except (urllib.error.URLError, ConnectionError, TimeoutError, OSError):
        raise BridgeError(NOT_RUNNING) from None
    except ValueError:
        raise BridgeError("The bridge sent a reply that could not be read.") from None

    if not payload.get("ok"):
        raise BridgeError(payload.get("error") or "Dreamweaver reported an unknown error.")
    return payload.get("result")
