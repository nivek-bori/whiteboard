import { useEffect, useRef, useState } from 'react';
import type { FormEvent } from 'react';
import { maxCodexMessageLength, type CodexReply } from '../../shared/codex-chat';
import type { CodexConnectionControls } from './useCodexConnection';
import './CodexSidebar.css';

interface CodexSidebarProps {
  token: string;
  visible: boolean;
  onClose(): void;
  connection: CodexConnectionControls;
}

interface Exchange {
  question: string;
  reply?: CodexReply;
}

function chatError(detail: string) {
  if (detail.startsWith('Codex board operation ')) {
    // The operation error may quote a board ID. Keep it verbatim.
    return detail.replace(/^Codex board operation /, 'Board operation ');
  }
  return detail.replace(/\bCodex (?=connection|reply|edit|plan)/g, '')
    .replace(/\b(?:the )?Codex\b/gi, (_, offset: number) => offset === 0 ? 'The assistant' : 'the assistant');
}

export function CodexSidebar({ token, visible, onClose, connection }: CodexSidebarProps) {
  const [draft, setDraft] = useState('');
  const [exchanges, setExchanges] = useState<Exchange[]>([]);
  const [waiting, setWaiting] = useState(false);
  const [stopping, setStopping] = useState(false);
  const [stopError, setStopError] = useState(false);
  const pending = useRef(false);
  const composer = useRef<HTMLTextAreaElement>(null);
  const log = useRef<HTMLDivElement>(null);
  const { status, checking } = connection;
  const ready = status?.state === 'ready';

  useEffect(() => {
    if (visible) composer.current?.focus();
  }, [visible]);

  useEffect(() => {
    const element = log.current;
    if (visible && element) element.scrollTop = element.scrollHeight;
  }, [exchanges, visible]);

  async function send(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const question = draft.trim();
    if (!question || pending.current || checking || !ready) return;
    pending.current = true;
    setWaiting(true);
    setStopError(false);
    setDraft('');
    setExchanges((prior) => [...prior, { question }]);
    composer.current?.focus();

    const reply = await connection.send(question);
    if (reply.kind !== 'answer') setDraft((current) => current || question);
    setExchanges((prior) => [...prior.slice(0, -1), { question, reply }]);
    pending.current = false;
    setWaiting(false);
    setStopping(false);
  }

  async function stop() {
    composer.current?.focus();
    setStopping(true);
    setStopError(false);
    try {
      await window.codexChat.stop(token);
    } catch {
      setStopping(false);
      setStopError(true);
    }
  }

  const connectionFailed = !checking && status !== null && !ready;

  return (
    <aside className="codex-sidebar" hidden={!visible} aria-label="Chat"
      onKeyDown={(event) => event.stopPropagation()}>
      <button type="button" aria-label="Close Chat" title="Close Chat" className="codex-sidebar-close" onClick={onClose}>
        <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5"
          strokeLinecap="round" aria-hidden="true">
          <path d="m4 4 8 8m0-8-8 8" />
        </svg>
      </button>
      <div className="codex-sidebar-transcript" ref={log} role="log" aria-label="Chat messages"
        tabIndex={exchanges.length ? 0 : undefined}>
        {exchanges.length > 0 && (
          <ol className="codex-sidebar-messages">
            {exchanges.map(({ question, reply }, index) => (
              <li className="codex-sidebar-exchange" key={index}>
                <div className="codex-sidebar-message codex-sidebar-question" role="group" aria-label="You">
                  <p>{question}</p>
                </div>
                {reply && !(reply.kind === 'error' && reply.reconnect) && (
                  <div className={`codex-sidebar-message${reply.kind === 'error' ? ' is-error' : ''}`}
                    role="group" aria-label="Assistant">
                    <p>{reply.kind === 'answer' ? reply.text : reply.kind === 'error' ? chatError(reply.detail) : 'Stopped.'}</p>
                  </div>
                )}
              </li>
            ))}
          </ol>
        )}
      </div>
      <p className={`codex-sidebar-status${connectionFailed ? ' is-error' : ''}`} role="status">
        {connectionFailed ? 'Error: no Codex connection' : stopError ? 'Couldn’t stop the reply. Try Stop again.' :
          waiting ? (stopping ? 'Stopping…' : 'Waiting for a reply…') : ''}
      </p>

      <form className="codex-sidebar-composer" onSubmit={(event) => { void send(event); }}>
        <textarea aria-label="Message" ref={composer}
          maxLength={maxCodexMessageLength} value={draft}
          onChange={(event) => setDraft(event.currentTarget.value)}
          onKeyDown={(event) => {
            if (event.key === 'Enter' && (event.metaKey || event.ctrlKey) && !event.nativeEvent.isComposing) {
              event.preventDefault();
              event.currentTarget.form?.requestSubmit();
            }
          }}
        />
        <div className="codex-sidebar-composer-footer">
          {waiting ? (
            <button type="button" disabled={stopping} onClick={() => { void stop(); }}>Stop</button>
          ) : (
            <button type="submit" aria-label="Send" title="Send" className="codex-sidebar-send"
              disabled={!ready || checking || !draft.trim()}>
              <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5"
                strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <path d="M8 12V4m-4 4 4-4 4 4" />
              </svg>
            </button>
          )}
        </div>
      </form>
    </aside>
  );
}
