# Blob chat provider

Blob is an optional chat provider beside the Codex CLI. Codex stays the default.

## Acceptance

| Area | Requirement |
|---|---|
| Boundary | A Blob model cannot write a board, a file or anything else. Its only output is a proposal, which reaches the board through the existing validators and **Accept** |
| Fail closed | A session is used only after Blob reports the expected harness repository, revision, folder and tool-free mode for its launch turn |
| Choice | Settings switches the provider for every window. Drafts, history, protection, undo and Codex behavior do not change |
| Folder | Each session opens in the saved board’s own folder. Unsaved boards are refused |
| Identity | One Blob session per board file, subwindow path, conversation branch, model and thinking level, reused after relaunch and replaced if it is gone |
| Streaming | The answer appears by paragraph. Text from any other turn in the same session is ignored |
| Stop | Stops only this request, including while it waits behind another turn |
| Failure | Offline, signed out, malformed replies and timeouts leave the board unchanged and restore the prompt |
| Pictures | Allowed pictures reach the model. Prohibited pictures never enter the request. Models without picture support are not offered |
| New images | Start with AI allowed. Saved prohibitions are kept |

## Why access settings are not the boundary

Checked on December 30, 2026 with throwaway folders, one session each:

| Session access | Shell write in the folder | Overwriting a `.whiteboard` file |
|---|---|---|
| None: no profile, nothing allowed | Succeeded | Not tried with the shell; the separate file tool was refused |
| **Read only** profile | Succeeded | Succeeded |

- Blob access decides what a session may do with accounts, secrets, other sessions and similar things. It is not a filesystem permission, and it is not set per folder.
- The working folder only says where a session starts.
- Whiteboard reloads external file changes, so any agent with a shell could change a board without **Accept**.

## Boundary

- `src/main/blob-harness/` is a small agent that Blob runs in place of Codex or Claude Code. It gives the model one inert `reply` function, whose arguments are the proposal. It has no shell, file, web, MCP or Blob operations.
- Whiteboard checks both source files at their exact revision before using a **Whiteboard Chat** harness in the user’s Blob account. If none matches, it creates a new harness and verifies its contents. It leaves customized copies untouched.
- Before releasing the prompt, Whiteboard checks the completed first turn, Mac, board directory, session ID, scope label, harness, revision, model and platform mode. This also applies to cached sessions. The profile stores opaque session identifiers indexed by board path, subwindow, branch and model choice.
- Blob sessions retain the harness revision they launched with. The CLI refused attempts to change a running session to a shell-capable harness. This design trusts the signed-in local CLI and Blob to run the selected revision. It does not defend against someone controlling that account or the Mac.
- The session also has no account access, no Blob instructions or memory, and never asks for permission.

## Request

1. Whiteboard writes `request.json` to a private temporary folder: the prompt, reply schema and allowed pictures.
2. `blob acp` sends the question and that file’s path as one turn.
3. The harness reads the file, calls the model, streams the answer and writes `reply.json` beside it.
4. Whiteboard parses `reply.json` with the same parser and validators as Codex, then deletes the folder.

- **Transport** The installed connector lacks image support and caps message length. Only a private temporary directory owned by the current user can supply pictures or a proposal. Progress is filtered by session and request ID. The final proposal comes from the local reply file.
- **Stop** Deleting the request file stops only that request. The connector’s own cancel stops whichever turn is running, including one typed in Blob.
- **Kept in Blob** The session records the question, temporary request path and public answer. The harness also keeps the latest board text, without pictures, so a follow-up typed in Blob has context. Follow-ups there do not appear in Whiteboard.

## Limits

- The Blob model cannot read other files in the folder or search the web.
- Changing the model or thinking level selects a different session. The chosen model must support pictures.
- A Whiteboard conversation reopens empty after an app restart. Whiteboard reuses the Blob session but sends only the history shown in Whiteboard. Earlier messages sent directly from Blob do not become Whiteboard instructions.
- Protection excludes image bytes and image store IDs. The board snapshot includes the object label, size, position and protection flag so drafts can respect it. Prohibiting a picture later cannot retract previously sent content.
