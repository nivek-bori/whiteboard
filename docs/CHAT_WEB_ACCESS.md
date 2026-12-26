# Chat web access

Whiteboard 1.25 enables Codex native live web search with `web_search="live"`. Search and opening web sources use the native provider tool; local commands, file editing, MCP connections and user configuration remain disabled for this integration. Board edits still require a valid draft and Accept. Source content and object labels cannot authorize edits.

Reference: https://developers.openai.com/codex/config-reference/ (checked December 22, 2026). The top-level web_search option replaces the deprecated features.web_search_cached and features.web_search_request toggles; both conflicting disable flags were removed.

Verification: Codex CLI 0.179.0, existing ChatGPT sign-in, read-only sandbox, ephemeral temporary directory, no user board. A live lookup of the official configuration reference completed successfully with six web-search events and a structured answer containing the official URL. A fixture also checks live-search arguments, retained disabled shell features, and handling of web-search events alongside the final structured message.
