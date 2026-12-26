# Codex web tool progress in Whiteboard Chat

## Provider evidence

- **CLI surface.** `codex exec --json` streams one JSON object per stdout line during a turn. Whiteboard already requests native live search through `web_search="live"`. Its existing read-only sandbox, ephemeral turn and structured reply path also apply to turns that use the web. [Codex non-interactive mode](https://developers.openai.com/codex/noninteractive/) · [Codex configuration reference](https://developers.openai.com/codex/config-reference/) · [Whiteboard web access](CHAT_WEB_ACCESS.md)
- **Release checked.** The installed binary reports `codex-cli 0.180.0`. The release formatter emits dot-delimited `item.started` and `item.completed` envelopes with a flattened `item.type: "web_search"`. `item.id` correlates the two events within that process. `item.call_id` is the provider call identifier. A completion can be handled on its own. [0.180.0 JSONL schema](https://github.com/openai/codex/blob/cc8ab2ea5654c15673ca3095fee461c88429a0c3/codex-rs/exec/src/exec_events.rs#L9-L37) · [web item mapping](https://github.com/openai/codex/blob/cc8ab2ea5654c15673ca3095fee461c88429a0c3/codex-rs/exec/src/event_processor_with_jsonl_output.rs#L324-L342) · [item ID mapping](https://github.com/openai/codex/blob/cc8ab2ea5654c15673ca3095fee461c88429a0c3/codex-rs/exec/src/event_processor_with_jsonl_output.rs#L485-L533)
- **Update limit.** The 0.180.0 formatter defines `item.updated` and uses it for MCP progress and plan updates. Its web mapping emits start and completion. A provider can supply the action after start, and Codex can emit start and completion together when it first sees the item at completion. The UI therefore makes no promise about how early a label or query will appear. [Start and completion dispatch](https://github.com/openai/codex/blob/cc8ab2ea5654c15673ca3095fee461c88429a0c3/codex-rs/exec/src/event_processor_with_jsonl_output.rs#L666-L697) · [plan update dispatch](https://github.com/openai/codex/blob/cc8ab2ea5654c15673ca3095fee461c88429a0c3/codex-rs/exec/src/event_processor_with_jsonl_output.rs#L806-L830) · [completion-time start fallback](https://github.com/openai/codex/blob/cc8ab2ea5654c15673ca3095fee461c88429a0c3/codex-rs/core/src/stream_events_utils.rs#L432-L467)
- **Optional fields.** `WebSearchItem` can include untyped `results` when available. Official serialization tests cover an absent field, an empty array, content and a result-level 404. A terminal CLI item means the event lifecycle completed. It gives no success guarantee for every result. The previously tested `0.179.0` release has the same web action mapping. [Web item fields](https://github.com/openai/codex/blob/cc8ab2ea5654c15673ca3095fee461c88429a0c3/codex-rs/exec/src/exec_events.rs#L340-L351) · [official JSON output tests](https://github.com/openai/codex/blob/cc8ab2ea5654c15673ca3095fee461c88429a0c3/codex-rs/exec/tests/event_processor_with_json_output.rs#L434-L612) · [0.179.0 formatter](https://github.com/openai/codex/blob/def35dcf1e9d26e96d542cbe87d9db15d088cb6b/codex-rs/exec/src/event_processor_with_jsonl_output.rs#L321-L340)

### Observed JSONL

The actual 0.180.0 binary exited 0 and emitted these six web lines before `turn.completed`. The probe used a localhost Responses fixture, an empty CLI profile and synthetic inputs. It verified the CLI wire format without calling a live provider or using the user's account or boards.

```jsonl
{"type":"item.started","item":{"id":"item_1","type":"web_search","call_id":"ws_search","query":"","action":{"type":"other"}}}
{"type":"item.completed","item":{"id":"item_1","type":"web_search","call_id":"ws_search","query":"example docs ...","action":{"type":"search","queries":["example docs","example configuration"]}}}
{"type":"item.started","item":{"id":"item_2","type":"web_search","call_id":"ws_open","query":"","action":{"type":"other"}}}
{"type":"item.completed","item":{"id":"item_2","type":"web_search","call_id":"ws_open","query":"https://example.com/docs","action":{"type":"open_page","url":"https://example.com/docs"}}}
{"type":"item.started","item":{"id":"item_3","type":"web_search","call_id":"ws_find","query":"","action":{"type":"other"}}}
{"type":"item.completed","item":{"id":"item_3","type":"web_search","call_id":"ws_find","query":"'configuration' in https://example.com/docs","action":{"type":"find_in_page","url":"https://example.com/docs","pattern":"configuration"}}}
```

| CLI action | Provider fields | Chat label and detail |
| --- | --- | --- |
| `search` | Optional `action.query` and `action.queries[]`. Top-level `item.query` can be a generated summary. | **Search web** with the first available scalar query, first batch entry or top-level search summary, in that order. |
| `open_page` | Optional `action.url`. | **Open page** with the sanitized action URL when available. |
| `find_in_page` | Optional `action.url` and `action.pattern`. Top-level `item.query` can include both in one label. | **Find on page** with the sanitized action URL when available. |
| `other` or missing action | An empty query is valid on start. | **Web tool** with the observed status until a specific action arrives. |

For Open and Find, read the structured URL field. The formatted top-level query can contain a find pattern or text that has no URL semantics. The UI suppresses find patterns. [Action schema](https://github.com/openai/codex/blob/cc8ab2ea5654c15673ca3095fee461c88429a0c3/codex-rs/protocol/src/models.rs#L2221-L2249) · [hosted response mapping](https://github.com/openai/codex/blob/cc8ab2ea5654c15673ca3095fee461c88429a0c3/codex-rs/core/src/event_mapping.rs#L233-L244) · [query label formatting](https://github.com/openai/codex/blob/cc8ab2ea5654c15673ca3095fee461c88429a0c3/codex-rs/core/src/web_search.rs#L3-L29)

## Whiteboard event contract

```ts
type WebProgress = { token: string; requestId: string } & (
  | { item: {
      id: string
      action: 'search' | 'open_page' | 'find_in_page' | 'other'
      status: 'in_progress' | 'completed' | 'failed'
      detail?: string
    } }
  | { truncated: true }
)
```

- **Provider callback.** `runCodexTurn(..., onWebProgress?)` frames stdout by newline and flushes the final fragment on normal process close. A split JSON token or UTF-8 code point survives stream chunking. The existing 1 MiB output limit and 180 s process limit cover the stream. Malformed lines, other item types and unsupported updates produce no progress. Callback failures leave the final reply path available. [Provider](../src/main/codex-chat-provider.ts)
- **Main and preload.** An optional renderer-generated UUID v4 rides in `CodexSendOptions.requestId`. A valid request gets `codex-chat:web-progress` events on the invoking frame while its document and active controller still match. The preload subscription exposes the typed payload and a disposer. The normal send invocation still resolves with the structured reply, draft, stop or error. [Main relay](../src/main/codex-chat.ts) · [shared contract](../src/shared/codex-chat.ts) · [preload](../src/preload-codex-chat.ts) · [Electron frame IPC](https://www.electronjs.org/docs/latest/api/web-frame-main#framesendchannel-args)
- **Chat.** Subscribe before invoking send and filter by both token and request ID. Merge start and completion under the originating question by item ID. Completed rows follow their successful exchange across branch switches and in-memory Chat remounts. Failed or stopped attempts with activity keep their last visible rows in a separate display entry. No event means no web activity row. [Chat UI](../src/renderer/components/CodexSidebar.tsx) · [workspace Chat validation](../src/shared/workspace-session.ts)

## Lifetimes, limits and privacy

- **Stop, reset and close.** Stop preserves the existing subprocess abort and queue recovery. The main relay suppresses output after abort, reset, document release or frame destruction. Chat ignores progress as soon as Stop is requested and removes the subscription on reply or unmount. Pending rows become **Interrupted** on Stop or when an answer arrives without an item completion, and **Failed** on a turn error. Completed rows keep their reported status. A bare CLI `item.completed` is terminal; it provides no result-success flag.
- **Queues and branch isolation.** Generate the UUID when a queued message actually starts. A regular turn failure can advance the queue, while Stop and reconnect errors restore waiting prompts through the existing composer path. Progress carries the document token for source validation and the UUID for individual send routing. Conversation and draft identity continue to follow the existing routing rules.
- **Bounds.** Each send admits up to 100 distinct items and up to one terminal transition per admitted item. An explicit truncation row appears once further items are dropped. Detail is capped at 500 UTF-16 code units with an ellipsis. Validated in-memory remounts can retain at most 800 rows across branches and apply the existing Chat history limits.
- **Allowed data.** Forward only the action, bounded plain-text detail, item ID and status. Omit results, snippets, find patterns, raw output, renderer IPC internals and all unrelated provider data. URL detail accepts HTTP(S) and displays the origin and path without credentials, query strings or fragments. URLs are selectable text and trigger no navigation or fetch. Search queries can still contain user data. Keep activity in the current conversation's memory, outside persisted sessions, prompt history and draft authorization.

## Verification boundaries

- **Isolated binary probe.** Verified hosted-style start and completion mapping for a multi-query search, page open and page find. A fixture controls its event timing. The probe cannot establish when a live provider will return action details.
- **Focused tests.** The new unit spec exercises chunk boundaries, correlation, field filtering, limits, terminal fragments, callback failure, Stop/reset/close and remount validation. The new Electron acceptance spec covers visible in-flight rows, completion, ordinary failure, Stop and queue isolation. [Unit spec](../tests/unit/codex-chat-web.test.ts) · [Electron acceptance spec](../tests/e2e/chat-web-progress.spec.ts)
