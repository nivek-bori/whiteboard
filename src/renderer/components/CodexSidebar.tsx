import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import type { FormEvent } from 'react';
import { maxCodexMessageLength, type CodexDraft } from '../../shared/codex-chat';
import type { CodexConnectionControls } from './useCodexConnection';
import './CodexSidebar.css';

interface CodexSidebarProps {
  draftVisible: boolean;
  onToggleLayer(): void;
  token: string;
  visible: boolean;
  draft: CodexDraft | null;
  isCurrentDocument(token: string): boolean;
  onDraftChange(token: string, draft: CodexDraft | null): void;
  onViewDraft(composer: DOMRect): void;
  onApplied(): void;
  onClose(): void;
  connection: CodexConnectionControls;
}

interface Exchange {
  question: string;
  answer?: string;
}

function chatError(detail: string) {
  if (detail.startsWith('Codex board operation ')) {
    // The operation error may quote a board ID. Keep it verbatim.
    return detail.replace(/^Codex board operation /, 'Board operation ');
  }
  return detail.replace(/\bCodex (?=connection|reply|edit|plan)/g, '')
    .replace(/\b(?:the )?Codex\b/gi, (_, offset: number) => offset === 0 ? 'The assistant' : 'the assistant');
}

export function CodexSidebar({
  token, visible, draft, draftVisible, onToggleLayer, isCurrentDocument, onDraftChange, onViewDraft, onApplied, onClose, connection,
}: CodexSidebarProps) {
  const [message, setMessage] = useState('');
  const [exchanges, setExchanges] = useState<Exchange[]>([]);
  const [historyOpen, setHistoryOpen] = useState(true);
  const [waiting, setWaiting] = useState(false);
  const [stopping, setStopping] = useState(false);
  const [decision, setDecision] = useState<'applyDraft' | 'discardDraft' | null>(null);
  const [notice, setNotice] = useState<{ text: string; error?: boolean } | null>(null);
  const mounted = useRef(false);
  const pending = useRef(false);
  const stopPending = useRef<symbol | null>(null);
  const deciding = useRef(false);
  const panel = useRef<HTMLElement>(null);
  const composer = useRef<HTMLTextAreaElement>(null);
  const log = useRef<HTMLDivElement>(null);
  const historyId = useId();
  const { status, checking } = connection;
  const ready = status?.state === 'ready';

  useLayoutEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);

  useEffect(() => {
    if (visible) composer.current?.focus({ preventScroll: true });
  }, [visible]);

  useEffect(() => {
    const element = log.current;
    if (visible && historyOpen && element) element.scrollTop = element.scrollHeight;
  }, [exchanges, historyOpen, visible]);

  function current() {
    return mounted.current && isCurrentDocument(token);
  }

  async function send(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const question = message.trim();
    if (!question || pending.current || deciding.current || checking || !ready || !current()) return;
    pending.current = true;
    setWaiting(true);
    setNotice(null);
    setMessage('');
    setExchanges((prior) => [...prior, { question }]);
    composer.current?.focus({ preventScroll: true });

    const reply = await connection.send(question);
    if (!current()) return;
    if (reply.kind === 'answer') {
      const answer = reply.text.trim();
      if (reply.draft) onDraftChange(token, reply.draft);
      if (answer) setExchanges((prior) => [...prior.slice(0, -1), { question, answer }]);
      else if (!reply.draft) setNotice({ text: 'No changes proposed.' });
    } else {
      setMessage((value) => value || question);
      setNotice(reply.kind === 'stopped' ? { text: 'Stopped.' }
        : reply.reconnect ? null : { text: chatError(reply.detail), error: true });
    }
    pending.current = false;
    stopPending.current = null;
    setWaiting(false);
    setStopping(false);
  }

  async function stop() {
    if (!pending.current || stopPending.current || !current()) return;
    const request = Symbol();
    stopPending.current = request;
    composer.current?.focus({ preventScroll: true });
    setStopping(true);
    setNotice(null);
    try {
      await window.codexChat.stop(token);
    } catch {
      if (!current() || stopPending.current !== request) return;
      stopPending.current = null;
      setStopping(false);
      setNotice({ text: 'Couldn’t stop the reply. Try Stop again.', error: true });
    }
  }

  async function decide(action: 'applyDraft' | 'discardDraft') {
    if (!draft || pending.current || deciding.current || !current()) return;
    deciding.current = true;
    composer.current?.focus({ preventScroll: true });
    setDecision(action);
    setNotice(null);
    const failure = action === 'applyDraft' ? 'Couldn’t apply the draft.' : 'Couldn’t discard the draft.';
    const result = await window.codexChat[action](token, draft.id).catch(() => ({ ok: false as const, error: failure }));
    if (!current()) return;
    deciding.current = false;
    setDecision(null);
    if (!result.ok) {
      setNotice({ text: chatError(result.error), error: true });
      return;
    }
    const stillFocused = panel.current?.contains(document.activeElement);
    onDraftChange(token, null);
    if (stillFocused && action === 'applyDraft') onApplied();
    if (stillFocused && action === 'discardDraft') composer.current?.focus({ preventScroll: true });
  }

  const connectionFailed = !checking && status !== null && !ready;
  const statusText = notice?.text ?? (connectionFailed ? 'Error: no Codex connection'
    : waiting ? (stopping ? 'Stopping…' : 'Waiting for a reply…')
      : decision === 'applyDraft' ? 'Applying draft…' : decision === 'discardDraft' ? 'Discarding draft…' : '');
  const answer = exchanges.at(-1)?.answer;

  return (
    <aside className="codex-sidebar global-chat" hidden={!visible} aria-label="Chat" ref={panel}
      onKeyDown={(event) => {
        event.stopPropagation();
        if (event.key === 'Escape' && !event.nativeEvent.isComposing) {
          event.preventDefault();
          onClose();
        }
      }}>
      <div className="codex-sidebar-header">
        {draft && <button type="button" className="workspace-draft-label draft-visibility"
          aria-label="Show draft layer" aria-pressed={draftVisible} onClick={onToggleLayer}
          title={draftVisible ? 'Hide draft layer' : 'Show draft layer'}>
          <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" aria-hidden="true">
            <path d="M2 12s3.5-6 10-6 10 6 10 6-3.5 6-10 6S2 12 2 12Z" /><circle cx="12" cy="12" r="2.5" />
            {!draftVisible && <path d="m3 3 18 18" />}
          </svg>
          Draft
        </button>}
        <div className="codex-sidebar-window-actions">
          {exchanges.length > 0 && (
            <button type="button" aria-label="History" aria-controls={historyId} aria-expanded={historyOpen}
              className="history-toggle" title={historyOpen ? 'Show latest reply' : 'Show conversation'}
              onClick={() => setHistoryOpen((open) => !open)}>
              <svg width="15" height="15" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden="true">
                <path d="M3 5h14M3 10h14M3 15h9" />
              </svg>
            </button>
          )}
          <button type="button" aria-label="Close Chat" title="Close Chat" className="codex-sidebar-close" onClick={onClose}>
            <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5"
              strokeLinecap="round" aria-hidden="true">
              <path d="m4 4 8 8m0-8-8 8" />
            </svg>
          </button>
        </div>
      </div>
      <div className="codex-sidebar-transcript" hidden={!historyOpen || exchanges.length === 0} id={historyId} ref={log} role="log"
        aria-label="Chat messages" tabIndex={historyOpen ? 0 : undefined}>
        {exchanges.length > 0 && (
          <ol className="codex-sidebar-messages">
            {exchanges.map(({ question, answer: priorAnswer }, index) => (
              <li className="codex-sidebar-exchange" key={index}>
                <div className="codex-sidebar-message codex-sidebar-question" role="group" aria-label="You">
                  <p>{question}</p>
                </div>
                {priorAnswer && (
                  <div className="codex-sidebar-message" role="group" aria-label="Assistant">
                    <p>{priorAnswer}</p>
                  </div>
                )}
              </li>
            ))}
          </ol>
        )}
      </div>
      <div aria-live="polite" hidden={historyOpen} className="codex-sidebar-latest">
        {answer && (
          <div className="codex-sidebar-message" role="group" aria-label="Assistant" tabIndex={0}>
            <p>{answer}</p>
          </div>
        )}
      </div>
      <p className={`codex-sidebar-status${notice?.error || (!notice && connectionFailed) ? ' is-error' : ''}`} role="status">
        {statusText}
      </p>
      <form className="codex-sidebar-composer" onSubmit={(event) => { void send(event); }}>
        <div className="codex-sidebar-input">
          <textarea aria-label="Message" ref={composer} rows={2}
            placeholder={draft ? 'Describe a revision or ask a question' : undefined}
            maxLength={maxCodexMessageLength} value={message}
            onChange={(event) => setMessage(event.currentTarget.value)}
            onKeyDown={(event) => {
              if (event.key === 'Enter' && (event.metaKey || event.ctrlKey) && !event.nativeEvent.isComposing) {
                event.preventDefault();
                event.currentTarget.form?.requestSubmit();
              }
            }}
          />
          {waiting ? (
            <button type="button" disabled={stopping} onClick={() => { void stop(); }}>Stop</button>
          ) : (
            <button type="submit" aria-label="Send" title="Send" className="codex-sidebar-send"
              disabled={!ready || checking || decision !== null || !message.trim()}>
              <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5"
                strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <path d="M8 12V4m-4 4 4-4 4 4" />
              </svg>
            </button>
          )}
        </div>
        {draft && (
          <div className="codex-sidebar-draft-actions">
            <button type="button" onClick={() => { if (panel.current) onViewDraft(panel.current.getBoundingClientRect()); }}>
              View Draft
            </button>
            <button type="button" disabled={waiting || decision !== null} onClick={() => { void decide('discardDraft'); }}>
              Discard
            </button>
            <button type="button" className="codex-sidebar-apply" disabled={waiting || decision !== null}
              onClick={() => { void decide('applyDraft'); }}>Apply</button>
          </div>
        )}
      </form>
    </aside>
  );
}
