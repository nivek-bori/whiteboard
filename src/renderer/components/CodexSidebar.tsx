import { useEffect, useRef, useState } from 'react';
import type { FormEvent, ReactNode } from 'react';
import { maxCodexMessageLength } from '../../shared/codex-chat';
import type { CodexConnection, CodexReply } from '../../shared/codex-chat';
import './CodexSidebar.css';

interface CodexSidebarProps {
  token: string;
  visible: boolean;
  onClose(): void;
  shortcutControl: ReactNode;
}

interface Exchange {
  question: string;
  reply?: CodexReply;
}

const unavailable: CodexConnection = {
  state: 'unavailable',
  detail: 'Codex connection is unavailable. Try again.',
  custom: false,
};

export function CodexSidebar({ token, visible, onClose, shortcutControl }: CodexSidebarProps) {
  const [connection, setConnection] = useState<CodexConnection | null>(null);
  const [checking, setChecking] = useState(false);
  const [draft, setDraft] = useState('');
  const [exchanges, setExchanges] = useState<Exchange[]>([]);
  const [waiting, setWaiting] = useState(false);
  const [stopping, setStopping] = useState(false);
  const [stopError, setStopError] = useState(false);
  const initialCheck = useRef(false);
  const pending = useRef(false);
  const checkingRef = useRef(false);
  const composer = useRef<HTMLTextAreaElement>(null);
  const log = useRef<HTMLDivElement>(null);

  async function check(action: 'connect' | 'chooseBinary' | 'useDefault') {
    if (checkingRef.current || pending.current) return;
    checkingRef.current = true;
    setChecking(true);
    try {
      const status = await window.codexChat[action](token);
      if (status) setConnection(status);
    } catch {
      setConnection({ ...unavailable, custom: connection?.custom ?? false });
    } finally {
      checkingRef.current = false;
      setChecking(false);
    }
  }

  useEffect(() => {
    if (!visible) return;
    if (!initialCheck.current) {
      initialCheck.current = true;
      void check('connect');
    }
    composer.current?.focus();
  }, [visible]);

  useEffect(() => {
    const element = log.current;
    if (visible && element) element.scrollTop = element.scrollHeight;
  }, [exchanges, visible]);

  async function send(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const question = draft.trim();
    if (!question || pending.current || checkingRef.current || connection?.state !== 'ready') return;
    pending.current = true;
    setWaiting(true);
    setStopError(false);
    setDraft('');
    setExchanges((prior) => [...prior, { question }]);
    composer.current?.focus();

    let reply: CodexReply;
    try {
      reply = await window.codexChat.send(token, question);
    } catch {
      reply = { kind: 'error', detail: 'Couldn’t send the message. Check the connection and try again.', reconnect: true };
    }
    if (reply.kind === 'error' && reply.reconnect) {
      setConnection({ ...unavailable, detail: reply.detail, custom: connection.custom });
    }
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

  const ready = connection?.state === 'ready';
  const status = checking || connection === null ? 'Checking connection…' : ready ? 'Connected' : connection.detail;
  return (
    <aside
      className="codex-sidebar"
      hidden={!visible}
      aria-label="Codex chat"
      onKeyDown={(event) => event.stopPropagation()}
    >
      <header className="codex-sidebar-header">
        <div>
          <h2>Codex</h2>
          <p className={`codex-sidebar-connection${ready && !checking ? ' is-connected' : ''}`} role="status">
            {status}
          </p>
        </div>
        <button type="button" aria-label="Close Codex" className="codex-sidebar-close" onClick={onClose}>
          <span aria-hidden="true">×</span>
        </button>
      </header>
      <div className="codex-sidebar-settings">
        <div className="codex-sidebar-actions">
          {!ready || connection?.custom ? (
            <button type="button" onClick={() => { void check('connect'); }} disabled={checking || waiting}>
              {ready ? 'Check connection' : 'Retry connection'}
            </button>
          ) : null}
          <button type="button" onClick={() => { void check('chooseBinary'); }} disabled={checking || waiting}>
            Choose Codex…
          </button>
          {connection?.custom && (
            <button type="button" onClick={() => { void check('useDefault'); }} disabled={checking || waiting}>
              Use automatic discovery
            </button>
          )}
        </div>
        {shortcutControl}
      </div>

      <div className="codex-sidebar-transcript" ref={log} role="log" aria-label="Codex messages" tabIndex={0}>
        {exchanges.length === 0 ? (
          <p className="codex-sidebar-empty">Ask about the boxes and arrows on this whiteboard.</p>
        ) : (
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
        <textarea
          aria-label="Message Codex"
          aria-describedby="codex-send-context"
          placeholder="Message Codex"
          ref={composer}
          maxLength={maxCodexMessageLength}
          value={draft}
          onChange={(event) => setDraft(event.currentTarget.value)}
          onKeyDown={(event) => {
            if (event.key === 'Enter' && (event.metaKey || event.ctrlKey) && !event.nativeEvent.isComposing) {
              event.preventDefault();
              event.currentTarget.form?.requestSubmit();
            }
          }}
        />
        <div className="codex-sidebar-composer-footer">
          <p id="codex-send-context">Sends this board’s boxes, arrows, and recent chat to Codex.</p>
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
