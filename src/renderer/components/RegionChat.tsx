import { useEffect, useRef, useState, type CSSProperties, type FormEvent } from 'react';
import { maxCodexMessageLength, type CodexDraft } from '../../shared/codex-chat';
import type { RegionThread } from '../../shared/region-chat';
import { useCodexConnection } from './useCodexConnection';
import './CodexSidebar.css';
import './RegionChat.css';

interface RegionChatProps {
  token: string;
  thread: RegionThread;
  draft: CodexDraft | null;
  onThreadChange(thread: RegionThread): void;
  onDraftChange(token: string, draft: CodexDraft | null): void;
  onViewDraft?(popup: DOMRect): void;
  onClose(): void;
}

export function RegionChat({ token, thread, draft, onThreadChange, onDraftChange, onViewDraft, onClose }: RegionChatProps) {
  const [message, setMessage] = useState('');
  const [question, setQuestion] = useState('');
  const [error, setError] = useState('');
  const [deciding, setDeciding] = useState(false);
  const lock = useRef(false);
  const panel = useRef<HTMLElement>(null);
  const input = useRef<HTMLTextAreaElement>(null);
  const log = useRef<HTMLDivElement>(null);
  const { status, checking, check } = useCodexConnection(token, true);
  const ready = status?.state === 'ready';
  const ownDraft = draft?.threadId === thread.id ? draft : null;
  const description = thread.anchor.kind === 'text' ? (thread.anchor.quote || 'Detached text')
    : thread.anchor.ids.length === 1 ? 'Selected object' : `${thread.anchor.ids.length} objects`;

  useEffect(() => { input.current?.focus({ preventScroll: true }); }, []);
  useEffect(() => {
    if (log.current) log.current.scrollTop = log.current.scrollHeight;
  }, [thread.history.length, question]);

  async function send(event: FormEvent) {
    event.preventDefault();
    const text = message.trim();
    if (lock.current || !ready || !text) return;
    lock.current = true;
    setQuestion(text);
    setMessage('');
    setError('');
    try {
      const reply = await window.codexChat.sendRegion(token, thread.id, text);
      if (reply.kind === 'answer') {
        if (reply.thread) onThreadChange(reply.thread);
        if (reply.draft) onDraftChange(token, reply.draft);
      } else {
        setMessage(current => current || text);
        if (reply.kind === 'error') {
          setError(reply.detail);
          if (reply.reconnect) void check();
        }
      }
    } catch {
      setMessage(current => current || text);
      setError('Couldn’t send or save this message. Try again.');
    } finally {
      setQuestion('');
      lock.current = false;
    }
  }

  async function decide(action: 'applyDraft' | 'discardDraft') {
    if (lock.current || !ownDraft) return;
    lock.current = true;
    setDeciding(true);
    setError('');
    try {
      const result = await window.codexChat[action](token, ownDraft.id, thread.id);
      if (result.ok) onDraftChange(token, null);
      else setError(result.error);
    } catch {
      setError('Couldn’t update the draft. Try again.');
    } finally {
      lock.current = false;
      setDeciding(false);
    }
  }

  return <aside role="dialog" aria-label="Selection chat" data-workspace-controls ref={panel}
    className="codex-sidebar region-chat" style={{ '--region-color': thread.color } as CSSProperties}
    onKeyDown={event => {
      if (event.key === 'Escape' && !deciding && !event.nativeEvent.isComposing) {
        event.preventDefault();
        event.stopPropagation();
        onClose();
      }
    }}>
    <div className="codex-sidebar-header">
      <span className="region-chat-dot" aria-hidden="true" />
      <span className="region-chat-title" title={description}>{description}</span>
      <button className="codex-sidebar-close" type="button" aria-label="Close selection chat" title="Close and delete this chat" disabled={deciding} onClick={onClose}>×</button>
    </div>
    <div className="codex-sidebar-transcript" role="log" aria-label="Conversation" ref={log}>
      {thread.history.map((turn,index) => <div key={index} className="codex-sidebar-exchange">
        <div className="codex-sidebar-message codex-sidebar-question" role="group" aria-label="You"><p>{turn.question}</p></div>
        {turn.answer && <div className="codex-sidebar-message" role="group" aria-label="Assistant"><p>{turn.answer}</p></div>}
      </div>)}
      {question && <div className="codex-sidebar-message codex-sidebar-question" role="group" aria-label="You"><p>{question}</p></div>}
    </div>
    {ownDraft && <div className="codex-sidebar-draft-actions">
      {onViewDraft && <button type="button" onClick={() => panel.current && onViewDraft(panel.current.getBoundingClientRect())}>View Draft</button>}
      <button type="button" disabled={!!question || deciding} onClick={() => void decide('discardDraft')}>Discard</button>
      <button type="button" className="codex-sidebar-apply" disabled={!!question || deciding} onClick={() => void decide('applyDraft')}>Apply</button>
    </div>}
    {!ready && status && !checking && <p role="status" className="codex-sidebar-status is-error">
      Error: no Codex connection <button type="button" onClick={() => void check()}>Retry</button>
    </p>}
    {error && <p className="codex-sidebar-status is-error" role="alert">{error}</p>}
    <form className="codex-sidebar-composer" onSubmit={event => void send(event)}>
      <div className="codex-sidebar-input">
        <textarea rows={2} aria-label="Selection message" placeholder="Message…" ref={input}
          value={message} maxLength={maxCodexMessageLength} onChange={e => setMessage(e.target.value)}
          onKeyDown={e => {
            if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
              e.preventDefault();
              e.currentTarget.form?.requestSubmit();
            }
          }} />
        {question ? <button type="button" onClick={() => void window.codexChat.stop(token, thread.id)
          .catch(() => setError('Couldn’t stop the reply.'))}>Stop</button> :
          <button type="submit" aria-label="Send message" title="Send" className="codex-sidebar-send"
            disabled={!message.trim() || !ready || deciding}>
            <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5"
              strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M8 12V4m-4 4 4-4 4 4" /></svg>
          </button>}
      </div>
    </form>
  </aside>;
}
