import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { FormEvent } from 'react';
import { hasOwn, type Board } from '../../shared/board';
import { maxCodexMessageLength, type CodexDraft } from '../../shared/codex-chat';
import { existingRegion, sameRegion, type RegionAnchor } from '../../shared/region-chat';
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
  selection: RegionAnchor | null;
  selectionRequest: { anchor: RegionAnchor; serial: number } | null;
  boardTitle: string;
  board: Board;
  canUndo: boolean;
  onUndo(): void;
}

interface Exchange {
  id: number;
  question: string;
  answer: string;
}

interface DraftResolution {
  outcome: 'Applied' | 'Discarded';
  summary: string[];
}

interface DraftOrigin {
  draftId: string;
  exchangeId: number;
  selection: RegionAnchor | null;
}

function chatError(detail: string) {
  if (detail.startsWith('Codex board operation ')) {
    // The operation error may quote a board ID. Keep it verbatim.
    return detail.replace(/^Codex board operation /, 'Board operation ');
  }
  return detail.replace(/\bCodex (?=connection|reply|edit|plan)/g, '')
    .replace(/\b(?:the )?Codex\b/gi, (_, offset: number) => offset === 0 ? 'The assistant' : 'the assistant');
}

function describeSelection(board: Board, anchor: RegionAnchor) {
  if (anchor.kind === 'text') return `Selected text · “${anchor.quote}”`;
  const boxName = (id: string) => board.boxes[id]?.text.trim().split(/\r?\n/, 1)[0] || 'Untitled box';
  const names = anchor.ids.map((id) => {
    if (hasOwn(board.boxes, id)) return boxName(id);
    if (hasOwn(board.arrows, id)) {
      const { from, to } = board.arrows[id];
      return `${boxName(from)} → ${boxName(to)}`;
    }
    return 'Unavailable object';
  });
  return names.join(', ');
}

function describeDraft({ base, candidate }: CodexDraft) {
  const actions = { Added: [] as string[], Updated: [] as string[], Removed: [] as string[] };
  const groups = [['boxes', 'box', 'boxes'], ['arrows', 'connector', 'connectors'], ['trees', 'tree', 'trees']] as const;
  for (const [group, singular, plural] of groups) {
    const original = base[group] ?? {};
    const proposed = candidate[group] ?? {};
    let added = 0;
    let updated = 0;
    let removed = 0;
    for (const [id, entry] of Object.entries(proposed)) {
      if (!hasOwn(original, id)) added++;
      else {
        const before = new Map<string, unknown>(Object.entries(original[id]));
        const after = Object.entries(entry);
        if (before.size !== after.length || after.some(([field, value]) =>
          JSON.stringify(before.get(field)) !== JSON.stringify(value),
        )) updated++;
      }
    }
    for (const id of Object.keys(original)) if (!hasOwn(proposed, id)) removed++;
    for (const [action, count] of [['Added', added], ['Updated', updated], ['Removed', removed]] as const) {
      if (count) actions[action].push(`${count} ${count === 1 ? singular : plural}`);
    }
  }
  return Object.entries(actions).flatMap(([action, counts]) =>
    counts.length ? [`${action} ${counts.join(', ')}`] : [],
  );
}

export function CodexSidebar({
  token, visible, draft, draftVisible, onToggleLayer, isCurrentDocument, onDraftChange, onViewDraft, onApplied, onClose,
  connection, selection, selectionRequest, boardTitle, board, canUndo, onUndo,
}: CodexSidebarProps) {
  const [message, setMessage] = useState('');
  const [branches, setBranches] = useState<Exchange[][]>([[]]);
  const [branch, setBranch] = useState(0);
  const [scopedSelection, setScopedSelection] = useState<RegionAnchor | null>(null);
  const [incomingQuestion, setIncomingQuestion] = useState<string | null>(null);
  const [stopping, setStopping] = useState(false);
  const [decision, setDecision] = useState<'applyDraft' | 'discardDraft' | null>(null);
  const [notice, setNotice] = useState<{ text: string; error?: boolean } | null>(null);
  const [draftOrigin, setDraftOrigin] = useState<DraftOrigin | null>(null);
  const [draftResolutions, setDraftResolutions] = useState<Record<number, DraftResolution>>({});
  const [viewedDraftId, setViewedDraftId] = useState<string | null>(null);
  const mounted = useRef(false);
  const pending = useRef(false);
  const stopPending = useRef<symbol | null>(null);
  const deciding = useRef(false);
  const previousRequest = useRef<number | null>(null);
  const nextExchangeId = useRef(0);
  const panel = useRef<HTMLElement>(null);
  const composer = useRef<HTMLTextAreaElement>(null);
  const log = useRef<HTMLDivElement>(null);
  const selectionDetailsId = useId();
  const { status, checking } = connection;
  const ready = status?.state === 'ready';
  const exchanges = branches[branch];
  const waiting = incomingQuestion !== null;
  const branchLocked = Boolean(waiting || draft || decision);
  const currentDraft = draftOrigin?.draftId === draft?.id ? draftOrigin : null;
  const draftScope = currentDraft?.selection ?? null;
  const scopeMatchesDraft = !currentDraft || (draftScope && scopedSelection
    ? sameRegion(draftScope, scopedSelection)
    : draftScope === scopedSelection);
  const draftSummary = useMemo(() => draft ? describeDraft(draft) : [], [draft]);
  const staleScope = !!scopedSelection && !existingRegion(board, scopedSelection);
  const selectionDetail = scopedSelection && !staleScope && describeSelection(board, scopedSelection);
  const draftTitle = useMemo(() => {
    if (!draft) return '';
    const changed = Object.entries(draft.candidate.boxes).find(([id, box]) =>
      !hasOwn(draft.base.boxes, id) || draft.base.boxes[id].text !== box.text);
    const removed = Object.entries(draft.base.boxes).find(([id]) => !hasOwn(draft.candidate.boxes, id));
    return (changed ?? removed)?.[1].text.split(/\r?\n/, 1)[0] || 'Proposed changes';
  }, [draft]);

  useLayoutEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);

  useLayoutEffect(() => {
    if (selectionRequest && previousRequest.current !== selectionRequest.serial) {
      previousRequest.current = selectionRequest.serial;
      setScopedSelection(selectionRequest.anchor);
      setNotice(null);
      if (visible) composer.current?.focus({ preventScroll: true });
    }
  }, [selectionRequest, visible]);

  useEffect(() => {
    if (visible) composer.current?.focus({ preventScroll: true });
  }, [visible]);

  useEffect(() => {
    const element = log.current;
    if (visible && element) element.scrollTop = element.scrollHeight;
  }, [exchanges, incomingQuestion, visible]);

  function current() {
    return mounted.current && isCurrentDocument(token);
  }

  async function send(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const question = message.trim();
    if (!question || pending.current || deciding.current || checking || !ready || !scopeMatchesDraft || staleScope || !current()) return;
    pending.current = true;
    setIncomingQuestion(question);
    setNotice(null);
    setMessage('');
    composer.current?.focus({ preventScroll: true });

    const reply = await connection.send(question, {
      selection: scopedSelection ?? undefined,
      history: exchanges.map(({ question, answer }) => ({ question, answer })),
    });
    if (!current()) return;
    if (reply.kind === 'answer') {
      const exchange = { id: ++nextExchangeId.current, question, answer: reply.text };
      setBranches((prior) => prior.map((turns, index) => index === branch ? [...turns, exchange] : turns));
      if (reply.draft) {
        setDraftOrigin({ draftId: reply.draft.id, exchangeId: exchange.id, selection: scopedSelection });
        setViewedDraftId(null);
        onDraftChange(token, reply.draft);
      } else if (!exchange.answer.trim()) {
        setNotice({ text: 'No changes proposed.' });
      }
    } else {
      setMessage((value) => value || question);
      setNotice(reply.kind === 'stopped' ? { text: 'Stopped.' }
        : reply.reconnect ? null : { text: chatError(reply.detail), error: true });
    }
    pending.current = false;
    stopPending.current = null;
    setIncomingQuestion(null);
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
    if (currentDraft) {
      const outcome = action === 'applyDraft' ? 'Applied' : 'Discarded';
      setDraftResolutions((prior) => ({
        ...prior,
        [currentDraft.exchangeId]: { outcome, summary: draftSummary },
      }));
    }
    setDraftOrigin(null);
    setViewedDraftId(null);
    onDraftChange(token, null);
    if (stillFocused && action === 'applyDraft') onApplied();
  }

  function openBranch(index: number) {
    if (branchLocked || pending.current || deciding.current) return;
    setBranches([...branches, exchanges.slice(0, index + 1)]);
    setBranch(branches.length);
    setNotice(null);
    composer.current?.focus({ preventScroll: true });
  }

  function viewDraft() {
    if (!draft || !panel.current) return;
    if (draftVisible && viewedDraftId === draft.id) {
      onToggleLayer();
      return;
    }
    setViewedDraftId(draft.id);
    onViewDraft(panel.current.getBoundingClientRect());
  }

  const connectionFailed = !checking && status !== null && !ready;
  const statusText = notice?.text ?? (connectionFailed ? 'Error: no Codex connection'
    : staleScope ? 'Selection changed. Choose Whole board or select again with ⌘I.'
    : checking ? 'Checking connection…'
      : waiting ? (stopping ? 'Stopping…' : 'Waiting for a reply…')
        : decision === 'applyDraft' ? 'Applying draft…'
          : decision === 'discardDraft' ? 'Discarding draft…'
            : !scopeMatchesDraft ? 'Apply or discard the draft before sending with a different scope.' : '');
  const draftCard = draft && (
    <section className="codex-sidebar-draft" aria-label="Proposed changes">
      <div className="codex-draft-heading"><strong title={draftTitle}>{draftTitle}</strong><span>Draft</span></div>
      {draftSummary.length > 0 && <ul>{draftSummary.map((line) => <li key={line}>{line}</li>)}</ul>}
      <div className="codex-sidebar-draft-actions">
        <button type="button" onClick={viewDraft}>
          {draftVisible && viewedDraftId === draft.id ? 'View original' : 'View draft'}
        </button>
        <button type="button" disabled={waiting || decision !== null} onClick={() => { void decide('discardDraft'); }}>
          Discard
        </button>
        <button type="button" className="codex-sidebar-primary" disabled={waiting || decision !== null}
          onClick={() => { void decide('applyDraft'); }}>Apply to board</button>
      </div>
    </section>
  );

  return (
    <aside className="codex-sidebar global-chat" hidden={!visible} aria-label="Chat" ref={panel}
      onKeyDown={(event) => {
        event.stopPropagation();
        if (event.key === 'Escape' && !event.nativeEvent.isComposing) {
          event.preventDefault();
          onClose();
        }
      }}>
      <header className="codex-sidebar-header">
        <strong>Board chat</strong>
        <div className="codex-sidebar-window-actions">
          {draft && <button type="button" className="codex-sidebar-icon" aria-label="Show draft layer"
            aria-pressed={draftVisible} onClick={onToggleLayer} title={draftVisible ? 'Hide draft layer' : 'Show draft layer'}>
            <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" aria-hidden="true">
              <path d="M2 12s3.5-6 10-6 10 6 10 6-3.5 6-10 6S2 12 2 12Z" /><circle cx="12" cy="12" r="2.5" />
              {!draftVisible && <path d="m3 3 18 18" />}
            </svg>
          </button>}
          <button type="button" aria-label="Undo" title="Undo" className="codex-sidebar-icon" disabled={!canUndo}
            onClick={onUndo}>
            <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5"
              strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d="m5 3-3 3 3 3M2 6h7a4 4 0 0 1 4 4v2" />
            </svg>
          </button>
          <button type="button" aria-label="Close Chat" title="Close Chat" className="codex-sidebar-icon" onClick={onClose}>
            <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5"
              strokeLinecap="round" aria-hidden="true">
              <path d="m4 4 8 8m0-8-8 8" />
            </svg>
          </button>
        </div>
      </header>
      {branches.length > 1 && (
        <div className="codex-sidebar-branch">
          <select aria-label="Conversation branch" value={branch} disabled={branchLocked}
            onChange={(event) => { setBranch(Number(event.currentTarget.value)); setNotice(null); }}>
            {branches.map((_, index) => (
              <option key={index} value={index}>{index === 0 ? 'Original conversation' : `Branch ${index}`}</option>
            ))}
          </select>
        </div>
      )}
      <div className="codex-sidebar-transcript" ref={log}>
        {(exchanges.length > 0 || waiting || branches.length > 1) && (
          <div className="codex-sidebar-conversation">
            <span>Conversation</span>
            <h2>{boardTitle}</h2>
          </div>
        )}
        <div role="log" aria-label="Chat messages" tabIndex={exchanges.length > 0 ? 0 : undefined}>
          <ol className="codex-sidebar-messages">
            {exchanges.map(({ id, question, answer }, index) => {
              const resolution = draftResolutions[id];
              return (
                <li className="codex-sidebar-exchange" key={id}>
                  <Question text={question} />
                  {answer.trim() && (
                    <div className="codex-sidebar-message" role="group" aria-label="Assistant">
                      <strong>Assistant</strong>
                      <p>{answer}</p>
                      <button type="button" disabled={branchLocked} onClick={() => openBranch(index)}>Branch from here</button>
                    </div>
                  )}
                  {currentDraft?.exchangeId === id && draftCard}
                  {resolution && (
                    <div className="codex-sidebar-draft-resolution">
                      <strong>{resolution.outcome}</strong>
                      {resolution.summary.length > 0 && <span>{resolution.summary.join(' · ')}</span>}
                    </div>
                  )}
                </li>
              );
            })}
            {waiting && <li><Question text={incomingQuestion} /></li>}
          </ol>
        </div>
        {draft && !currentDraft && draftCard}
      </div>
      <p className={`codex-sidebar-status${notice?.error || (!notice && connectionFailed) ? ' is-error' : ''}`} role="status">
        {statusText}
      </p>
      <form className="codex-sidebar-composer" onSubmit={(event) => { void send(event); }}>
        <label>Message
          <textarea ref={composer} rows={2}
            placeholder={draft ? 'Describe a revision or ask a question' : exchanges.length ? 'Ask a follow-up…' : 'Ask about this board…'}
            maxLength={maxCodexMessageLength} value={message}
            onChange={(event) => setMessage(event.currentTarget.value)}
            onKeyDown={(event) => {
              if (event.key === 'Enter' && (event.metaKey || event.ctrlKey) && !event.nativeEvent.isComposing) {
                event.preventDefault();
                event.currentTarget.form?.requestSubmit();
              }
            }}
          />
        </label>
        <div className="codex-sidebar-composer-actions">
          <select aria-label="Scope" aria-describedby={selectionDetail ? selectionDetailsId : undefined}
            value={scopedSelection ? 'selection' : 'board'} disabled={waiting || decision !== null}
            onChange={(event) => {
              setScopedSelection(event.currentTarget.value === 'selection' ? selection : null);
              setNotice(null);
            }}>
            <option value="board">Whole board</option>
            <option value="selection" disabled={!selection && !scopedSelection}>Selection</option>
          </select>
          {waiting ? (
            <button type="button" disabled={stopping} onClick={() => { void stop(); }}>Stop</button>
          ) : (
            <button type="submit" aria-label="Send" title="Send (⌘↵)" className="codex-sidebar-primary"
              disabled={!ready || checking || decision !== null || !scopeMatchesDraft || staleScope || !message.trim()}>
              Send <span aria-hidden="true">↑</span>
            </button>
          )}
        </div>
        {selectionDetail && (
          <p className="codex-sidebar-scope-detail" id={selectionDetailsId} title={selectionDetail}>
            {selectionDetail}
          </p>
        )}
      </form>
    </aside>
  );
}

function Question({ text }: { text: string }) {
  return (
    <div className="codex-sidebar-message codex-sidebar-question" role="group" aria-label="You">
      <strong>You</strong>
      <p>{text}</p>
    </div>
  );
}
