# Dreamweaver MCP

> **Work in progress.** This project is still in development. Expect rough edges and changes.
> It has only been tested on one Windows 11 machine with Dreamweaver 2021 (21.8.1), and a few
> parts are not fully verified yet (see [Known limits](#known-limits)). Use it at your own risk,
> and read what `install.ps1` changes before you run it.

Lets Claude (Claude Code and the Claude desktop app) control **Adobe Dreamweaver** on Windows:
see what is open, open / save / close pages, switch sites, refresh after files change on disk,
update pages from a template, and upload with the site's saved server settings.

It only does what Dreamweaver itself can do. Normal file editing stays with Claude's regular
file tools: edit the file, then ask Claude to call `dw_refresh`.

Tested on Windows 11 with Dreamweaver 2021 (21.8.1, CEP 12). Other builds that use CEP 9 or
newer should work, but are untested.

## How it works

```
Claude  --stdio-->  MCP server (Python)  --HTTP, 127.0.0.1 only-->  Claude Bridge panel (CEP)  --evalScript-->  Dreamweaver API
(Code / desktop)    server\                  token required           extension\ (runs Node.js)                 dw, site, DWfile
```

Dreamweaver has no COM or ExtendScript interface, so the way in is a small **CEP extension**
(an HTML/JS panel) that runs inside Dreamweaver. It starts a tiny web server on `127.0.0.1:47821`
and runs a fixed list of Dreamweaver-side functions. The Python MCP server turns Claude's tool
calls into requests to that panel.

## Tools

| Tool | What it does |
|---|---|
| `dw_status` | Dreamweaver version, current site (name and local folder), open documents and unsaved changes |
| `dw_list_sites` / `dw_set_site` | List defined sites / switch the current site |
| `dw_open` | Open a file |
| `dw_get_source` | Read an open document's HTML from Dreamweaver, including unsaved edits |
| `dw_save` | Save one document or all documents with changes |
| `dw_close` | Close a document (refuses if it has unsaved changes) |
| `dw_refresh` | Refresh the Files panel and reload open documents that have no unsaved changes |
| `dw_update_template_pages` | Push a changed `.dwt` template into the pages built from it, without a dialog |
| `dw_put` | Upload files with the site's saved remote settings. Needs `confirm=true`; Claude is told to ask you first |
| `dw_eval` | Raw Dreamweaver JavaScript. Only exists if `allow_eval` is `true` in `config.json` (off by default) |

All tools take normal Windows paths such as `C:\sites\demo\index.html`.

**Not included, on purpose:** a sitewide link checker. Dreamweaver's API can start a link
check but cannot return the results, so it could not be done honestly.

## Install

You need: Windows, Dreamweaver (Creative Cloud), Python 3.10+, [uv](https://docs.astral.sh/uv/) and Git.
Claude Code and/or the Claude desktop app.

1. Clone this repo and open a **normal PowerShell window** in it (not one inside another tool's sandbox, because the installer writes to the real Windows registry).
2. Run:
   ```powershell
   .\install.ps1
   ```
3. Fully restart Dreamweaver, then open **Window → Extensions → Claude Bridge**. The panel should say `listening on 127.0.0.1:47821`.
4. Fully quit and reopen the Claude desktop app. In Claude Code, run `/mcp` to see the `dreamweaver` server.

Options: `-NewToken` (replace the secret), `-AllowEval`, `-SkipClaudeCode`, `-SkipDesktop`,
`-DesktopConfig <path>` (if `claude_desktop_config.json` isn't found), `-CsxsVersion <n>`.
It is safe to run again.

### What the installer changes

- Registry: `HKCU\Software\Adobe\CSXS.<N>\PlayerDebugMode = "1"` (N is detected from your Dreamweaver). This lets Dreamweaver load an extension that isn't signed by Adobe. The old value is saved.
- Folder `%APPDATA%\Adobe\CEP\extensions\com.claude.dwbridge\` (the panel).
- Folder `%APPDATA%\dreamweaver-mcp\` with `config.json` (secret token), `logs\` and `install-state.json`.
- `server\.venv` inside this repo (created with `uv sync`).
- A `dreamweaver` entry in Claude Code's user config (`~\.claude.json`) and in Claude desktop's `claude_desktop_config.json`. Both files get a timestamped backup first, and other servers are kept.

## Uninstall

```powershell
.\uninstall.ps1
```

Removes all of the above and restores the old `PlayerDebugMode` value. The config backups are kept
unless you add `-RemoveBackups`. Delete the repo folder to remove `server\.venv`.

## Example requests

- "What site is open in Dreamweaver?"
- "Open `C:\sites\demo\about.html` in Dreamweaver."
- "Change the heading in `index.html`, then refresh Dreamweaver." (Claude edits the file, then calls `dw_refresh`.)
- "I changed the template. Update the pages that use it."
- "Show me what is in the open about page right now, including unsaved changes."
- "Upload `index.html` to the server." (Claude asks you to confirm before `dw_put` runs.)

## Try it on the included test site

`test-site\` has three pages built from one template (`Templates\main.dwt`). To use it:

```powershell
.\dev\make-test-site-ste.ps1
```

then in Dreamweaver choose **Site → Manage Sites → Import** and pick `dev\test-site.ste`. It has no
remote server, so `dw_put` is not testable there.

## Troubleshooting

| Problem | What to do |
|---|---|
| **"Claude Bridge" is not under Window → Extensions** | Fully restart Dreamweaver after installing. Check that `PlayerDebugMode` is `1` (a string) under `HKCU\Software\Adobe\CSXS.<N>` and that N matches your Dreamweaver's CEP version. Look in `%TEMP%\CEPHtmlEngine*-DRWV-*-com.claude.dwbridge.panel.log` for `Signature verification failed`, which means debug mode isn't set where Dreamweaver reads it. |
| **Debug mode "is set" but nothing changes** | Registry changes made from inside a sandboxed app (some tools, the Microsoft Store Claude app) can go to a private copy Dreamweaver never sees. Run `install.ps1` from a normal PowerShell window and check with `reg query HKCU\Software\Adobe\CSXS.12`. |
| **Port in use** | The panel shows `port in use` if something else holds 47821. Change `port` in `%APPDATA%\dreamweaver-mcp\config.json` and restart Dreamweaver. |
| **Token mismatch** | The server says the bridge rejected the token. Restart Dreamweaver, or run `install.ps1` again (it keeps the existing token) or with `-NewToken` then restart Dreamweaver and Claude. |
| **"Open Dreamweaver (and the Claude Bridge panel…)"** | Dreamweaver isn't running, or the panel isn't open. Open **Window → Extensions → Claude Bridge**. |
| **A call times out after 20 seconds** | Dreamweaver is probably showing a dialog (for example "Revert?", "Save changes?" or a warning) that needs you. Answer it, then retry. |
| **Inspecting the panel** | While Dreamweaver runs, open `http://localhost:8088` in Chrome. Raise `LogLevel` (string) under the same `CSXS.<N>` key to get more CEP logging. |
| **`pytest.exe` or other launchers are blocked** | Some Windows machines block launcher `.exe` files in virtual environments. Run tests with `uv run python -m pytest` (from `server\`). |

## Security notes

- The bridge listens on `127.0.0.1` only and requires a random 64-character token stored in `%APPDATA%\dreamweaver-mcp\config.json`. Treat that file like a password. Requests over 64 KB are refused, calls run one at a time, and only whitelisted operations run.
- The server never reads or returns your Dreamweaver server passwords. `dw_put` just tells Dreamweaver to upload using the settings it already has, and is gated by `confirm=true`.
- `dw_eval` (raw JavaScript inside Dreamweaver) is off unless you set `allow_eval` to `true`. Leave it off unless you are debugging.
- `PlayerDebugMode` lets Dreamweaver run **any** unsigned CEP extension while it is on. Uninstall puts it back.
- Any program running as your Windows user could read `config.json` and use the bridge. This is meant for a personal machine.

## Development

```powershell
cd server
uv run python -m pytest        # tests use a fake bridge, no Dreamweaver needed
```

- `extension\` holds the panel: `CSXS\manifest.xml`, `main.js` (web server and request handling) and `host\dw_ops.js` (the code that runs inside Dreamweaver; its JavaScript engine is old and has **no JSON**, so it builds JSON by hand).
- `server\dreamweaver_mcp\` holds the MCP server (`server.py`) and the bridge client (`bridge_client.py`). Never print to stdout there, because stdout is the MCP channel.
- `dev\` has helper scripts: `deploy.ps1` (copy the extension into the CEP folder), `call.ps1` (send one call to the bridge by hand) and `probe.ps1`.
- Don't reload the panel from Chrome DevTools: it leaves the old server answering with no link to Dreamweaver. Restart Dreamweaver instead.
- An invisible auto-start version of the bridge was tried and did not start on its own in Dreamweaver 2021, so it was removed. Leave the Claude Bridge panel open and Dreamweaver normally reopens it next time.

## Known limits

- Windows only.
- Dreamweaver may show a dialog for some actions; the bridge can't click it for you.
- `dw_get_source` returns Dreamweaver's own formatting of the document, which can differ slightly from the file on disk.
- `dw_put` has only been checked for its "no remote server" refusal, not against a real server.
- The bridge does not start by itself: open **Window → Extensions → Claude Bridge** once (Dreamweaver may reopen it on later starts if you leave it open).
- `uninstall.ps1` has been written but not yet run on a real install.

## License

MIT, see `LICENSE`.
