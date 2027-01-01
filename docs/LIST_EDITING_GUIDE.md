# List editing in text labels

## Official editor guides

| Guide | Documented behavior |
| --- | --- |
| [Apple Notes · Add lists in Notes on Mac](https://support.apple.com/guide/notes/add-lists-apd93c815aa0/mac) | Asterisk, hyphen, or a number and period followed by Space starts a list. Return adds an item. Return twice ends the list. Tab and Shift+Tab change level. Shift+Return adds a soft break. Clicking a checklist circle toggles that one item. |
| [Notion · Keyboard shortcuts](https://www.notion.com/help/keyboard-shortcuts#markdown-style) | `*`, `-`, or `+` plus Space creates a bullet. `[]` plus Space creates a to-do. `1.` plus Space creates a numbered list. Shift+Enter adds a line inside a block. Tab nests under the preceding block, Shift+Tab unnests, and selecting a parent includes its descendants. |
| [Microsoft · Create a list in Word for the web](https://support.microsoft.com/en-us/word/how-do-i-create-a-list-in-word-for-the-web) | `1.` plus Space starts numbering. Enter inserts the next bullet or number. Tab after creating a new item nests it, Shift+Tab returns to the preceding level, and Enter twice or Backspace on the last empty marker ends the list. |
| [Microsoft · Change numbering in Word](https://support.microsoft.com/en-us/word/change-the-numbering-in-a-numbered-list) | Numbering follows a sequence, with explicit options to set a starting number or restart at 1. |

The guides do not prescribe how to serialize the lists as plain text, handle an outdent in the middle of a subtree, or split a label that has children. The matrix records Whiteboard’s choices for those cases.

## Interaction matrix

| Input | Whiteboard behavior |
| --- | --- |
| **Type a prefix then Space** | At the start of a line or after indentation made of tabs or pairs of spaces, `-`, `*`, or `+` becomes `• `. `1.` starts numbering. `[]` and `[ ]` become `☐ `, and `[x]` becomes `☑ `. `• [ ]` and `• [x]` allow a typed Markdown task to complete after the first space converts its bullet. |
| **Enter in a nonempty item** | Adds a sibling of the same kind. A to-do sibling starts unchecked. At the end of a label or continuation, the new sibling follows the entire subtree. Inside a label, Enter splits it at the selection and the following child lines attach to the new sibling by indentation. |
| **Enter in an empty item** | Outdents one level. At level zero it removes the marker so typing continues on a plain line. Whitespace-only labels and continuations count as empty. |
| **Shift+Enter** | Starts a continuation one indent deeper than the item. If the moved suffix would parse as a new marker or code fence, it adds one extra space so the suffix stays literal. Enter from a continuation uses the owning item’s type and level. |
| **Tab or Shift+Tab in a list** | Tab moves selected items and their subtrees to the preceding sibling’s child level, creating one if needed. Shift+Tab lines each item up with its actual parent while preserving relative levels in its subtree. An indented item with no parent moves left by one level. A selection ending at the next line’s start excludes that line. Tab needs a prior sibling at the same level. A selection with a plain line, or an outdent with a level-zero root, falls through as one operation. |
| **Backspace at the label start** | Outdents a nested item and subtree. At level zero it removes the marker and promotes its child items one level. At the start of a continuation it removes the continuation indentation. Native editing handles Backspace elsewhere and Enter selections spanning physical lines. |
| **Activate a checkbox** | Replaces the one glyph at the checkbox’s current UTF-16 marker offset. The item stays in place and its label and formatting are preserved. Checked content becomes darker and less saturated with a faint gray strike; unchecking restores its original color. |
| **Left/Right and Shift+Left/Right** | Never stop left of a marker. Left from the first word goes to the end of the previous line, and Right from there goes back to the first word. Option+Left from the first word does the same as Left. Other word movement stays native. |
| **Change numbered items** | Update the affected suffix of consecutive numbered siblings. Deeper items can sit between siblings without breaking the sequence. A plain line, or a different marker type at the same level, breaks it. A new nested sequence starts at 1. Existing sequence starts and unaffected sublists are preserved. |

**Settings → Editing → Indent size** shows each tab as 2, 4, 6, or 8 spaces, with 4 as the default. Existing and new lists reflow immediately in each open window. The setting never rewrites a board. List indentation is stored as tabs in edited text, so a text editor can display the same levels at its own tab width.

In a fixed-width box, wrapped rows of a list item start under its first word. A soft-continuation line wraps under its own first word. A list box renders at least 36 px wider than the deepest indent that needs to wrap, and width resizing stops there.

The caret and selection endpoints stay right of the marker: **⌘←** stops at the first word, and **←** from there jumps to the end of the previous line (on the first line it stays put). The highlight skips list indentation, markers, and their following space, including in multiline selections and **⌘A**. Copy, cut, and delete still use the full selection, including any markers and indentation inside it.

Deleting across a line break with a selection, Cut, Backspace or forward Delete renumbers the affected items in the same undo step. The list keeps its starting number. Forward Delete at the end of a list line joins the next numbered item and removes its indent and marker. A blank or plain line separates lists until it is deleted.

## Stored text and Markdown

- **Canonical text** uses one tab per level, `• ` for bullets, a positive decimal followed by `. ` for numbers, and `☐ ` or `☑ ` for to-dos. Tabs and markers travel with rich clipboard fragments, save, autosave, and history.
- **Legacy text** keeps its original bytes when viewed, opened for editing, or resized. In a list consistent with Whiteboard’s original four-space levels, four spaces become one tab level. In a list with other space widths, distinct widths map in order to distinct tab levels, preserving parent and numbering relationships. A list that already contains tabs keeps their levels and treats two legacy spaces as one indentation unit. A continuation of a tab-indented item needs tab indentation too. Plain separators and fenced code retain their literal whitespace. Editing a legacy label saves its displayed tab indentation in that label only. Undo back to the original text restores the original stored indentation.
- **Plain-text ambiguity** means a line such as `1. Text` is an ordered item when edited, including on a preexisting board. Raw `- Text` or `[ ] Text` stays plain until explicitly normalized. Backslash-prefixed literals and fenced code are excluded by the list helper. A line with a canonical marker that is typed into a continuation can become a nested item.
- **`normalizeListMarkers`** is an opt-in transform for a standalone Markdown fragment. It converts `-`, `*`, `+`, `[]`, `[ ]`, `[x]`, and their Markdown task forms such as `- [ ]` at line starts. Decimal markers already use the stored syntax. It preserves even-space indentation, existing line endings, labels, and clipped formatting. Both backtick and tilde fences are skipped. It performs no renumbering.
- **Paste recommendation** is to use the helper at the start of a plain paragraph when pasting standalone Markdown, before inline Markdown decoding removes escapes such as `\*`. Continue to prefer the canonical rich clipboard data when present. A paste inside a label, literal paste, or a paste into an existing fenced block should bypass marker normalization. The fragment helper can recognize fences in the fragment itself. The caller owns the destination context.

## Renderer contract

```ts
const next = editList(
  { text, formats, range, backward, composing },
  'space' // 'enter' | 'soft-enter' | 'indent' | 'outdent' | 'backspace' | { type: 'toggle', offset }
);
```

- **Input** comes from `readRichText`. `range` is half-open, ordered, and measured in UTF-16 code units. `backward` records the DOM selection’s anchor direction separately. `formats` are sorted, nonoverlapping source runs. Invalid offsets, a split surrogate or CRLF, ongoing composition, and actions outside applicable lists return `null`.
- **Dispatch** uses plain Space from cancellable `beforeinput` with `inputType === 'insertText'` and `data === ' '`. Use Enter, Shift+Enter, Tab, Shift+Tab, and Backspace from the focused rich editor with no command modifiers. Prevent default for a successfully applied action. A null result falls through to existing editing, focus navigation, and shortcuts.
- **Composition** stays native. Ignore both `KeyboardEvent.isComposing` or `InputEvent.isComposing` and the editor’s own composition state when either indicates the IME is active. At `compositionend`, sync the committed DOM through the usual input path. Do not scan committed text for retroactive prefix conversion.
- **One undo step** comes from `next.replacements[0]`. Its `start` and `end` select the affected source interval, and its `text` and `formats` describe the inserted fragment with fragment-relative offsets. Use `selectRichRange` followed by one native `insertHTML` command, or one native delete for an empty fragment. Build the HTML with `writeRichText` in a detached element with `white-space: pre-wrap` and explicit marks. The replacement interval can contain untouched marked text between two changed markers. A diff of the text alone can misidentify equal characters at the edges of an indentation edit, so use the supplied replacement when possible.
- **Synchronization** runs once after the native command. Suppress reentrant input handlers, including smart punctuation, while applying the transaction. Restore `next.range` and `next.backward` with the DOM selection APIs. `next.text` and `next.formats` are the expected editor snapshot. Leave the live editor mounted. Generated indentation and continuation prefixes are unmarked. Typed prefix replacements, rewritten marker glyphs, and rewritten numbers inherit the original marker’s marks. Continued label text retains its own marks. If the renderer preserves active typing marks at a collapsed caret, retain that state separately from the serialized ranges.
- **Line endings** are parsed as LF, CRLF, or CR. New breaks use LF and unrelated source breaks are retained. Clipboard normalization already uses LF. If a legacy CR survives in the affected native fragment, preserve it when serializing HTML or map the DOM text, formats, and selection to LF together before planning. A literal CR in an HTML string may normalize during parsing.
- **Rendered to-dos** come from `listItems(text)`. Each item exposes physical line bounds `start` and `end`, `markerStart`, `contentStart`, `depth`, `kind`, and `checked` for a to-do. The to-do marker spans `[markerStart, markerStart + 1)`. Wrap its existing glyph in a span with `data-text-offset`, `role="checkbox"`, `aria-checked`, an accessible name from its label, and a keyboard activation path. Resolve the offset against the current snapshot on activation. An editing toggle uses the same native transaction. A rendered toggle uses the existing board edit/history command so Undo and autosave match ordinary document edits.

## Verification

- Unit coverage includes typed prefixes, scoped numbering, selection direction, nested subtrees, continuations, toggle ranges, formatted fragments, fenced Markdown, CRLF, Unicode, and IME fallthrough.
- Packaged app checks cover native undo and redo, clipboard, save and reopen, subwindows, and keyboard and mouse activation. Those checks run after renderer integration.
