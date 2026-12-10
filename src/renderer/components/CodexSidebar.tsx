import { useEffect, useRef, useState } from 'react';
import type { FormEvent } from 'react';
import { maxCodexMessageLength, type CodexReply } from '../../shared/codex-chat';
import type { CodexConnectionControls } from './useCodexConnection';
import './CodexSidebar.css';

interface CodexSidebarProps {
  token: string;
  visible: boolean;
  onClose(): void;
  onSettings(): void;
  connection: CodexConnectionControls;
}

interface Exchange {
  question: string;
  reply?: CodexReply;
}

export function CodexSidebar({ token, visible, onClose, onSettings, connection }: CodexSidebarProps) {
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

  const statusLabel = checking || status === null ? 'Checking connection…' : ready ? 'Connected' : status.detail;

  return (
    <aside className="codex-sidebar" hidden={!visible} aria-label="Codex chat"
      onKeyDown={(event) => event.stopPropagation()}>
      <header className="codex-sidebar-header">
        <div>
          <h2>Codex</h2>
          <p className={`codex-sidebar-connection${ready && !checking ? ' is-connected' : ''}`} role="status">
            {statusLabel}
          </p>
          {status && !ready && !checking && (
            <button type="button" className="codex-sidebar-open-settings" onClick={onSettings}>
              Open Codex Settings
            </button>
          )}
        </div>
        <button type="button" aria-label="Close Codex" className="codex-sidebar-close" onClick={onClose}>
          <span aria-hidden="true">×</span>
        </button>
      </header>
      <div className="codex-sidebar-transcript" ref={log} role="log" aria-label="Codex messages"
        tabIndex={exchanges.length ? 0 : undefined}>
        {exchanges.length > 0 && (
          <ol className="codex-sidebar-messages">
            {exchanges.map(({ question, reply }, index) => (
              <li className="codex-sidebar-exchange" key={index}>
                <div className="codex-sidebar-message codex-sidebar-question">
                  <strong>You</strong>
                  <p>{question}</p>
                </div>
                {reply && (
                  <div className={`codex-sidebar-message${reply.kind === 'error' ? ' is-error' : ''}`}>
                    <strong>Codex</strong>
                    <p>{reply.kind === 'answer' ? reply.text : reply.kind === 'error' ? reply.detail : 'Stopped.'}</p>
                  </div>
                )}
              </li>
            ))}
          </ol>
        )}
      </div>
      <p className="codex-sidebar-waiting" role="status">
        {stopError ? 'Couldn’t stop Codex. Try Stop again.' : waiting ? (stopping ? 'Stopping…' : 'Waiting for Codex…') : ''}
      </p>

      <form className="codex-sidebar-composer" onSubmit={(event) => { void send(event); }}>
        <textarea aria-label="Message Codex" placeholder="Message Codex" ref={composer}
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
            <button type="submit" className="codex-sidebar-send" disabled={!ready || checking || !draft.trim()}>
              Send
            </button>
          )}
        </div>
      </form>
    </aside>
  );
}
