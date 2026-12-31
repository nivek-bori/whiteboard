import { useEffect, useId, useImperativeHandle, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { ClipboardEvent, FormEvent, KeyboardEvent, Ref } from 'react';
import { chatContextCharacter, chatContextSegments, chatContextTitle, checkedChatMentions, readableChatText,
  type ChatComposerValue, type ChatContextInsertion } from '../../shared/chat-context';
import { chatProviderNames } from '../../shared/chat-provider';
import { chatScopeKey, maxCodexContextObjects, maxCodexMessageLength, type CodexDraft, type CodexReply,
  type CodexWebActivity, type CodexWebItem } from '../../shared/codex-chat';
import type { WorkspaceChatExchange, WorkspaceChatResolution, WorkspaceChatState } from '../../shared/workspace-session';
import { chatContextClass, copyChatRange, insertChatComposer, pasteChatValue, readChatComposer, selectChatRange,
  writeChatComposer } from '../editor/chat-composer';
import { noteNativeLineBreak, type EditorRange } from '../editor/rich-text';
import { captureChatWorkspace, changeCount, describeDraft, joinChatPrompts, prepareChatQuestion, trimChatPrompt,
  type QueuedPrompt } from './codex-sidebar-model';
import type { CodexConnectionControls } from './useCodexConnection';
import './CodexSidebar.css';

interface CodexSidebarProps {
  available: boolean;
  draftVisible: boolean;
  onHideDraft(): void;
  token: string;
  boardPath?: string[];
  visible: boolean;
  draft: CodexDraft | null;
  isCurrentDocument(token: string): boolean;
  onDraftChange(token: string, draft: CodexDraft | null): void;
  onViewDraft(): void;
  onApplied(): void;
  connection: CodexConnectionControls;
  initialChat?: WorkspaceChatState;
  workspaceRef?: Ref<() => WorkspaceChatState | undefined>;
  contextInsertion?: ChatContextInsertion;
  onContextInserted?(key: number): void;
}

interface DraftOrigin {
  draftId: string;
  exchangeId: number;
}

export const chatBackgroundFocusEvent = 'chat-background-focus';
const visibleQuestionLines = 5;
const maximumComposerLines = 8;
const emptyComposer: ChatComposerValue = { text: '', mentions: [] };
const lengthNotice = 'Enter a message up to 8,000 characters, including object references.';
const contextNotice = `Include up to ${maxCodexContextObjects} object references per message.`;
const webActions: Record<CodexWebItem['action'], string> = {
  search: 'Search web', open_page: 'Open page', find_in_page: 'Find on page', other: 'Web tool',
};
const webStatuses: Record<CodexWebItem['status'], string> = {
  in_progress: 'In progress', completed: 'Completed', failed: 'Failed', interrupted: 'Interrupted',
};

function WebActivity({ activity }: { activity?: CodexWebActivity }) {
  if (!activity) return null;
  return (
    <ul className="codex-sidebar-web" aria-label="Web activity">
      {activity.items.map(item => (
        <li key={item.id} className="codex-sidebar-web-row">
          <span><strong>{webActions[item.action]}</strong>{item.detail && <> · {item.detail}</>}</span>
          <span>{webStatuses[item.status]}</span>
        </li>
      ))}
      {activity.truncated && <li>Additional web activity omitted.</li>}
    </ul>
  );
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
  token, visible, draft, draftVisible, onHideDraft, isCurrentDocument, onDraftChange, onViewDraft, onApplied,
  connection, initialChat, workspaceRef, contextInsertion, onContextInserted, available, boardPath = [],
}: CodexSidebarProps) {
  const [message, setMessage] = useState<ChatComposerValue>(() => ({
    text: initialChat?.message ?? '', mentions: initialChat?.mentions ?? [],
  }));
  const [branches, setBranches] = useState<WorkspaceChatExchange[][]>(initialChat?.branches ?? [[]]);
  const [branch, setBranch] = useState(initialChat?.branch ?? 0);
  const [incoming, setIncoming] = useState<Omit<WorkspaceChatExchange, 'answer'> & { answer?: string } | null>(null);
  const [webFailure, setWebFailure] = useState<{ branch: number; exchange: WorkspaceChatExchange } | null>(null);
  const [expandedQuestions, setExpandedQuestions] = useState<ReadonlySet<number>>(() => new Set());
  const [multiline, setMultiline] = useState(false);
  const [stopping, setStopping] = useState(false);
  const [decision, setDecision] = useState<'applyDraft' | 'discardDraft' | null>(null);
  const [notice, setNotice] = useState<{ text: string; error?: boolean } | null>(initialChat?.limited
    ? { text: 'Only part of this conversation fit in the saved workspace.' } : null);
  const [draftOrigin, setDraftOrigin] = useState<DraftOrigin | null>(null);
  const [draftResolutions, setDraftResolutions] = useState<Record<number, WorkspaceChatResolution>>(initialChat?.resolutions ?? {});
  const [queue, setQueue] = useState<QueuedPrompt[]>([]);
  const queued = useRef<QueuedPrompt[]>([]);
  const nextQueueId = useRef(0);
  const mounted = useRef(false);
  const pending = useRef(false);
  const webSubscription = useRef<(() => void) | null>(null);
  const stopPending = useRef<symbol | null>(null);
  const deciding = useRef(false);
  const nextExchangeId = useRef(0);
  const composerRevision = useRef(0);
  const lastRange = useRef<EditorRange | null>(null);
  const processedInsertion = useRef<number | undefined>(undefined);
  const [composing, setComposing] = useState(false);
  const composingRef = useRef(false);
  const deferredRestore = useRef<ChatComposerValue[]>([]);
  const panel = useRef<HTMLElement>(null);
  const composer = useRef<HTMLDivElement>(null);
  const composerMeasure = useRef<HTMLDivElement>(null);
  const composerForm = useRef<HTMLFormElement>(null);
  const log = useRef<HTMLDivElement>(null);
  const { status, checking } = connection;
  const ready = status?.state === 'ready';
  const exchanges = branches[branch];
  const transcript = webFailure?.branch === branch ?
    [...exchanges, webFailure.exchange].sort((a, b) => a.id - b.id) : exchanges;
  const waiting = incoming !== null;
  const branchLocked = Boolean(waiting || draft || decision);
  const currentDraft = draftOrigin?.draftId === draft?.id ? draftOrigin : null;
  const { summary: draftSummary, changes: draftChanges } = useMemo(
    () => draft ? describeDraft(draft) : { summary: [], changes: 0 }, [draft]);
  const savedState = useRef<WorkspaceChatState>({ branches, branch, message: message.text, mentions: message.mentions });
  const initialMessage = useRef(message);

  useLayoutEffect(() => {
    if (initialChat) nextExchangeId.current = Math.max(0, ...initialChat.branches.flatMap(turns => turns.map(({ id }) => id)));
    if (composer.current) writeChatComposer(composer.current, initialMessage.current);
    mounted.current = true;
    return () => {
      mounted.current = false;
      webSubscription.current?.();
      webSubscription.current = null;
    };
  }, [initialChat]);

  useLayoutEffect(() => {
    savedState.current = { branches, branch, message: message.text, mentions: message.mentions,
      resolutions: draftResolutions, limited: initialChat?.limited };
  }, [branches, branch, message, draftResolutions, initialChat]);
  useImperativeHandle(workspaceRef, () => () => {
    const state = savedState.current;
    const current = composer.current ? readChatComposer(composer.current) :
      { text: state.message, mentions: state.mentions ?? [] };
    const { text, mentions } = joinChatPrompts(current, deferredRestore.current);
    return captureChatWorkspace({ ...state, message: text, mentions }, queued.current);
  }, []);

  useEffect(() => {
    // Opening a tool must not take focus from a newly focused board.
    if (visible && !document.activeElement?.closest('[data-pane-id]')) {
      composer.current?.focus({ preventScroll: true });
    }
  }, [visible]);

  useLayoutEffect(() => {
    const editor = composer.current;
    if (!editor) return;
    const doc = editor.ownerDocument;
    function saveSelection() {
      if (doc.activeElement !== editor) return;
      const range = readChatComposer(editor!).range;
      if (range) lastRange.current = range;
    }
    function focusFromBackground() {
      if (!editor || doc.activeElement === editor && readChatComposer(editor).range) return;
      const range = lastRange.current;
      editor.focus({ preventScroll: true });
      if (range) selectChatRange(editor, range);
    }
    function beforeInput(event: InputEvent) {
      if (event.inputType.startsWith('format')) {
        event.preventDefault();
        return;
      }
      if (!event.cancelable || event.isComposing || !event.inputType.startsWith('insert')) return;
      const value = readChatComposer(editor!);
      const added = event.data?.length ?? (/^insert(LineBreak|Paragraph)$/.test(event.inputType) ? 1 : 0);
      if (!added || !value.range) return;
      const length = value.text.length - (value.range.end - value.range.start) + added;
      if (length > Math.max(maxCodexMessageLength, value.text.length)) {
        event.preventDefault();
        setNotice({ text: lengthNotice, error: true });
      }
    }
    doc.addEventListener('selectionchange', saveSelection);
    editor.addEventListener('beforeinput', beforeInput);
    editor.addEventListener(chatBackgroundFocusEvent, focusFromBackground);
    return () => {
      doc.removeEventListener('selectionchange', saveSelection);
      editor.removeEventListener('beforeinput', beforeInput);
      editor.removeEventListener(chatBackgroundFocusEvent, focusFromBackground);
    };
  }, []);

  useLayoutEffect(() => {
    const editor = composer.current;
    if (!visible || !editor || !contextInsertion || composing || processedInsertion.current === contextInsertion.key) return;
    processedInsertion.current = contextInsertion.key;
    const text = chatContextCharacter.repeat(contextInsertion.mentions.length);
    const mentions = checkedChatMentions(text, contextInsertion.mentions.map((mention, at) => ({ ...mention, at })),
      maxCodexContextObjects);
    if (mentions.length !== text.length) {
      setNotice({ text: contextNotice, error: true });
    } else if (mentions.length) {
      const current = readChatComposer(editor);
      const end = current.text.length;
      const range = (editor.ownerDocument.activeElement === editor ? current.range : lastRange.current) ?? { start: end, end };
      editor.focus({ preventScroll: true });
      selectChatRange(editor, { start: Math.min(range.start, end), end: Math.min(range.end, end) });
      replaceSelection(editor, { text, mentions });
    }
    onContextInserted?.(contextInsertion.key);
  }, [visible, contextInsertion, composing, onContextInserted]);

  useLayoutEffect(() => {
    const form = composerForm.current;
    const measure = composerMeasure.current;
    if (!visible || !form || !measure) return;
    let lastWidth = -1;
    function resize() {
      if (!form || !measure) return;
      const width = form.clientWidth;
      if (!width || width === lastWidth) return;
      lastWidth = width;
      const lineHeight = Number.parseFloat(getComputedStyle(measure).lineHeight);
      measure.style.removeProperty('width');
      setMultiline(measure.scrollHeight > Math.ceil(lineHeight));
    }
    resize();
    const observer = new ResizeObserver(resize);
    observer.observe(form);
    return () => observer.disconnect();
  }, [message, visible]);

  useEffect(() => {
    const element = log.current;
    if (visible && element) element.scrollTop = element.scrollHeight;
  }, [exchanges, incoming, visible]);

  function current() {
    return mounted.current && isCurrentDocument(token);
  }

  function setQueued(next: QueuedPrompt[]) {
    queued.current = next;
    setQueue(next);
  }

  function syncMessage(editor: HTMLElement, event?: InputEvent) {
    if (event?.inputType === 'insertLineBreak') noteNativeLineBreak(editor);
    if (event) setNotice(prior => prior?.error ? null : prior);
    const { text, mentions, range } = readChatComposer(editor);
    if (range) lastRange.current = range;
    composerRevision.current++;
    setMessage({ text, mentions });
  }

  function replaceMessage(value: ChatComposerValue) {
    const editor = composer.current;
    if (editor) {
      writeChatComposer(editor, value);
      if (editor.ownerDocument.activeElement === editor) {
        selectChatRange(editor, { start: value.text.length, end: value.text.length });
      }
    }
    lastRange.current = { start: value.text.length, end: value.text.length };
    setMessage(value);
  }

  function replaceSelection(editor: HTMLElement, value: ChatComposerValue) {
    const current = readChatComposer(editor);
    const range = current.range;
    if (!range || !value.text) return;
    if (current.text.length - (range.end - range.start) + value.text.length > maxCodexMessageLength) {
      setNotice({ text: lengthNotice, error: true });
      return;
    }
    const selected = current.mentions.filter(({ at }) => at >= range.start && at < range.end).length;
    if (current.mentions.length - selected + value.mentions.length > maxCodexContextObjects) {
      setNotice({ text: contextNotice, error: true });
      return;
    }
    if (insertChatComposer(editor, value)) {
      // execCommand fires input synchronously in Chromium. Read the resulting selection as well.
      lastRange.current = readChatComposer(editor).range;
      setNotice(null);
    } else {
      setNotice({ text: 'Couldn’t insert into the message. Try again.', error: true });
    }
  }

  function restorePrompts(prompts: ChatComposerValue[]) {
    if (composingRef.current) {
      deferredRestore.current.push(...prompts);
      return;
    }
    const editor = composer.current;
    if (!editor) return;
    const current = readChatComposer(editor);
    replaceMessage(joinChatPrompts({ text: current.text.trimEnd(), mentions: current.mentions }, prompts));
  }

  function copySelection(event: ClipboardEvent<HTMLDivElement>, cut: boolean) {
    const editor = event.currentTarget;
    const value = readChatComposer(editor);
    if (!value.range || value.range.start === value.range.end) return;
    event.preventDefault();
    copyChatRange(event.clipboardData, chatScopeKey(token, boardPath), value, value.range);
    if (cut) editor.ownerDocument.execCommand('delete');
  }

  function composerKey(event: KeyboardEvent<HTMLDivElement>) {
    if (composingRef.current || event.nativeEvent.isComposing || event.keyCode === 229) return;
    if (event.key === 'Enter' && !event.shiftKey) {
      event.preventDefault();
      composerForm.current?.requestSubmit();
      return;
    }
    if (event.metaKey || event.ctrlKey || event.altKey ||
        !['ArrowLeft', 'ArrowRight', 'Backspace', 'Delete'].includes(event.key)) return;
    const editor = event.currentTarget;
    const { range, mentions } = readChatComposer(editor);
    const arrow = event.key.startsWith('Arrow');
    const extend = arrow && event.shiftKey;
    if (!range || (!arrow && event.shiftKey) || (!extend && range.start !== range.end)) return;
    const selection = editor.ownerDocument.getSelection();
    const nativeRange = selection?.rangeCount ? selection.getRangeAt(0) : null;
    const backward = nativeRange && selection?.anchorNode === nativeRange.endContainer &&
      selection.anchorOffset === nativeRange.endOffset;
    const focus = backward ? range.start : range.end;
    const left = event.key === 'ArrowLeft' || event.key === 'Backspace';
    const at = left ? focus - 1 : focus;
    if (!mentions.some(mention => mention.at === at)) return;
    event.preventDefault();
    if (arrow) {
      const caret = left ? at : at + 1;
      const anchor = extend ? (backward ? range.end : range.start) : caret;
      selectChatRange(editor, { start: Math.min(anchor, caret), end: Math.max(anchor, caret) });
      if (anchor > caret && selection?.rangeCount) {
        const selected = selection.getRangeAt(0);
        selection.setBaseAndExtent(selected.endContainer, selected.endOffset, selected.startContainer, selected.startOffset);
      }
    } else {
      selectChatRange(editor, { start: at, end: at + 1 });
      editor.ownerDocument.execCommand('delete');
    }
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!available || composingRef.current || !composer.current || deciding.current || !current()) return;
    const prompt = trimChatPrompt(readChatComposer(composer.current));
    if (!prompt.text) return;
    if (prompt.mentions.length > maxCodexContextObjects) {
      setNotice({ text: contextNotice, error: true });
      return;
    }
    if (prompt.text.length > maxCodexMessageLength || prepareChatQuestion(prompt).question.length > maxCodexMessageLength) {
      setNotice({ text: lengthNotice, error: true });
      return;
    }
    if (!pending.current && (checking || !ready)) return;
    setNotice(null);
    if (pending.current) {
      setQueued([...queued.current, { id: ++nextQueueId.current, ...prompt }]);
      replaceMessage(emptyComposer);
      return;
    }
    composer.current?.focus({ preventScroll: true });
    replaceMessage(emptyComposer);
    void send(prompt, exchanges);
  }

  async function send(value: ChatComposerValue, history: WorkspaceChatExchange[], fromQueue = false) {
    const { question, context, authoredText } = prepareChatQuestion(value);
    const prompt = context.length ? { text: value.text, mentions: value.mentions } : undefined;
    pending.current = true;
    const id = ++nextExchangeId.current;
    const revision = composerRevision.current;
    const requestId = crypto.randomUUID();
    const questionTurn = { id, question, prompt };
    const webItems = new Map<string, CodexWebItem>();
    const webLimits: Pick<CodexWebActivity, 'truncated'> = {};
    let partial = '';
    let unsubscribe: (() => void) | undefined;
    setIncoming(questionTurn);

    let reply: CodexReply;
    try {
      unsubscribe = window.codexChat.onWebProgress(progress => {
        if (progress.token !== token || progress.requestId !== requestId || stopPending.current || !current() ||
            webSubscription.current !== unsubscribe) return;
        if ('item' in progress) {
          const { item } = progress;
          const prior = webItems.get(item.id);
          const action = item.action === 'other' && prior ? prior.action : item.action;
          const detail = item.detail ?? (prior?.action === action ? prior.detail : undefined);
          webItems.set(item.id, { ...item, action, ...(detail && { detail }) });
        } else if ('answer' in progress) {
          partial = progress.answer;
        } else {
          webLimits.truncated = true;
        }
        setIncoming({ ...questionTurn, answer: partial,
          ...((webItems.size || webLimits.truncated) && { webActivity: { items: [...webItems.values()], ...webLimits } }) });
      });
      webSubscription.current = unsubscribe;
      reply = await connection.send(token, question, {
        requestId,
        branch,
        boardPath,
        history: history.map(({ question, answer }) => ({ question, answer })),
        ...(context.length ? { context, authoredText } : {}),
      });
    } catch {
      reply = { kind: 'error', detail: 'Couldn’t send the message. Try again.' };
    } finally {
      if (unsubscribe && webSubscription.current === unsubscribe) {
        webSubscription.current = null;
        unsubscribe();
      }
    }
    if (!current()) return;
    const halted = reply.kind === 'stopped' || stopPending.current !== null
      || (reply.kind === 'error' && Boolean(reply.reconnect));
    const unfinished = reply.kind === 'error' && !stopPending.current ? 'failed' : 'interrupted';
    const webActivity: CodexWebActivity | undefined = webItems.size || webLimits.truncated ? {
      items: [...webItems.values()].map(item => item.status === 'in_progress' ? { ...item, status: unfinished } : item),
      ...webLimits,
    } : undefined;
    let nextHistory = history;
    if (reply.kind === 'answer') {
      const exchange = { ...questionTurn, answer: reply.text, ...(webActivity && { webActivity }) };
      nextHistory = [...history, exchange];
      setBranches((prior) => prior.map((turns, index) => index === branch ? [...turns, exchange] : turns));
      if (reply.draft) {
        setDraftOrigin({ draftId: reply.draft.id, exchangeId: exchange.id });
        onDraftChange(token, reply.draft);
      } else if (!exchange.answer.trim()) {
        setNotice(prior => prior?.error ? prior : { text: 'No changes proposed.' });
      }
    } else {
      if (webActivity) setWebFailure({ branch, exchange: { ...questionTurn, answer: '', webActivity } });
      if (fromQueue || context.length || composerRevision.current === revision) restorePrompts([value]);
      setQuestionExpanded(id, false);
      if (reply.kind === 'error' && !reply.reconnect) {
        setNotice({ text: chatError(reply.detail), error: true });
      } else {
        setNotice(prior => prior?.error ? prior : reply.kind === 'stopped' ? { text: 'Stopped.' } : null);
      }
    }
    pending.current = false;
    stopPending.current = null;
    setIncoming(null);
    setStopping(false);
    const waitingPrompts = queued.current;
    if (!waitingPrompts.length) return;
    if (halted) {
      setQueued([]);
      restorePrompts(waitingPrompts);
    } else {
      setQueued(waitingPrompts.slice(1));
      void send(waitingPrompts[0], nextHistory, true);
    }
  }

  async function stop() {
    if (!pending.current || stopPending.current || !current()) return;
    const request = Symbol();
    stopPending.current = request;
    composer.current?.focus({ preventScroll: true });
    setStopping(true);
    setNotice(null);
    try {
      await window.codexChat.stop(token, boardPath);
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
    const result = await window.codexChat[action](token, draft.id, boardPath).catch(() => ({ ok: false as const, error: failure }));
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
    onDraftChange(token, null);
    if (stillFocused && action === 'applyDraft') onApplied();
  }

  function setQuestionExpanded(id: number, expanded: boolean) {
    setExpandedQuestions((prior) => {
      if (prior.has(id) === expanded) return prior;
      const next = new Set(prior);
      if (expanded) next.add(id);
      else next.delete(id);
      return next;
    });
  }

  const connectionFailed = !checking && status !== null && !ready;
  const placeholder = draft ? 'Describe a revision or ask a question' : exchanges.length ? 'Ask a follow-up…' : 'Ask about this board…';
  const statusText = !available ? 'The whiteboard assigned to this chat is unavailable.' : notice?.text ?? (waiting ? ''
    : connectionFailed ? `Error: no ${chatProviderNames[status.provider ?? 'codex']} connection`
    : checking ? 'Checking connection…'
      : decision === 'applyDraft' ? 'Applying draft…'
        : decision === 'discardDraft' ? 'Discarding draft…'
        : '');
  return (
    <aside className="codex-sidebar global-chat" hidden={!visible} aria-label="Chat" ref={panel}
      onKeyDown={event => event.stopPropagation()}>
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
        <div role="log" aria-label="Chat messages" tabIndex={transcript.length > 0 ? 0 : undefined}>
          <ol className="codex-sidebar-messages">
            {transcript.map(({ id, question, answer, prompt, webActivity }) => {
              const resolution = draftResolutions[id];
              return (
                <li className="codex-sidebar-exchange" key={id}>
                  <Question text={question} prompt={prompt} expanded={expandedQuestions.has(id)}
                    onExpand={(expanded) => setQuestionExpanded(id, expanded)} />
                  <WebActivity activity={webActivity} />
                  {answer.trim() && (
                    <div className="codex-sidebar-message" role="group" aria-label="Assistant">
                      <strong>Assistant</strong>
                      <p>{answer}</p>
                    </div>
                  )}
                  {resolution && (
                    <div className="codex-sidebar-draft-resolution">
                      <strong>{resolution.outcome}</strong>
                      {resolution.summary.length > 0 && <span>{resolution.summary.join(' · ')}</span>}
                    </div>
                  )}
                </li>
              );
            })}
            {incoming && <li className="codex-sidebar-exchange" key={incoming.id}>
              <Question text={incoming.question} prompt={incoming.prompt} expanded={expandedQuestions.has(incoming.id)}
                onExpand={(expanded) => setQuestionExpanded(incoming.id, expanded)} />
              <WebActivity activity={incoming.webActivity} />
              {incoming.answer?.trim() && (
                <div className="codex-sidebar-message" role="group" aria-label="Assistant">
                  <strong>Assistant</strong>
                  <p>{incoming.answer}</p>
                </div>
              )}
              <div className="codex-sidebar-working">{incoming.answer === '' && status?.provider === 'blob' ? 'Reading board' : 'Working'}<span className="codex-sidebar-working-dots" aria-hidden="true" /></div>
            </li>}
          </ol>
        </div>
      </div>
      <p className={`codex-sidebar-status${notice?.error || (!notice && connectionFailed) ? ' is-error' : ''}`} role="status">
        {statusText}
      </p>
      {draft && (
        <section className="codex-sidebar-drafts" aria-label="Drafts">
          <h3 className="codex-sidebar-box-title">Drafts:</h3>
          <ul>
            <li className="codex-sidebar-draft-row" key={draft.id} data-selected={draftVisible}>
              <span className="codex-sidebar-draft-count" title={draftSummary.join(' · ')}>{changeCount(draftChanges)}</span>
              <button type="button" onClick={draftVisible ? onHideDraft : onViewDraft}>
                {draftVisible ? 'Hide changes' : 'View changes'}
              </button>
              <button type="button" disabled={waiting || decision !== null} onClick={() => { void decide('discardDraft'); }}>
                Discard
              </button>
              <button type="button" className="codex-sidebar-primary" disabled={!available || waiting || decision !== null}
                onClick={() => { void decide('applyDraft'); }}>Accept</button>
            </li>
          </ul>
        </section>
      )}
      {queue.length > 0 && (
        <ol className="codex-sidebar-queue" aria-label="Queued prompts">
          {queue.map(({ id, ...prompt }) => (
            <li key={id} title={readableChatText(prompt)}>
              <span><ChatPromptText prompt={prompt} /></span>
              <button type="button" className="codex-sidebar-icon" aria-label="Remove queued prompt"
                onClick={() => setQueued(queued.current.filter((entry) => entry.id !== id))}>
                <svg width="10" height="10" viewBox="0 0 10 10" fill="none" stroke="currentColor" strokeWidth="1.5"
                  strokeLinecap="round" aria-hidden="true"><path d="m2 2 6 6M8 2 2 8" /></svg>
              </button>
            </li>
          ))}
        </ol>
      )}
      <form ref={composerForm} className="codex-sidebar-composer" data-multiline={multiline}
        onSubmit={submit}>
        <div ref={composer} className="codex-sidebar-composer-input" contentEditable
          data-chat-background-composer={available && visible ? '' : undefined}
          role="textbox" aria-label="Message" aria-multiline="true" aria-placeholder={placeholder}
          data-empty={!message.text} style={{ maxHeight: `${maximumComposerLines * 20}px` }}
          onInput={(event) => syncMessage(event.currentTarget, event.nativeEvent as InputEvent)}
          onKeyDown={composerKey}
          onCompositionStart={() => {
            composingRef.current = true;
            setComposing(true);
          }}
          onCompositionEnd={(event) => {
            composingRef.current = false;
            setComposing(false);
            syncMessage(event.currentTarget);
            if (deferredRestore.current.length) {
              const prompts = deferredRestore.current;
              deferredRestore.current = [];
              restorePrompts(prompts);
            }
          }}
          onCopy={(event) => copySelection(event, false)}
          onCut={(event) => copySelection(event, true)}
          onPaste={(event) => {
            event.preventDefault();
            const value = pasteChatValue(event.clipboardData, chatScopeKey(token, boardPath));
            if (value) replaceSelection(event.currentTarget, value);
            else setNotice({ text: lengthNotice, error: true });
          }}
          onDragOver={(event) => event.preventDefault()}
          onDrop={(event) => {
            event.preventDefault();
            const editor = event.currentTarget;
            const caret = editor.ownerDocument.caretRangeFromPoint(event.clientX, event.clientY);
            if (!caret || !editor.contains(caret.startContainer)) return;
            editor.focus({ preventScroll: true });
            const selection = editor.ownerDocument.getSelection();
            selection?.removeAllRanges();
            selection?.addRange(caret);
            replaceSelection(editor, { text: event.dataTransfer.getData('text/plain').replace(/\r\n?/g, '\n'), mentions: [] });
          }}
        />
        <div ref={composerMeasure} className="codex-sidebar-composer-measure" aria-hidden="true">
          <ChatPromptText prompt={message} />{message.text.endsWith('\n') && '\u200B'}
        </div>
        {waiting ? (
          <button type="button" className="codex-sidebar-send" aria-label="Stop" title="Stop generating"
            disabled={stopping} onClick={() => { void stop(); }}>
            <svg className="codex-sidebar-progress" viewBox="0 0 24 24" fill="none" stroke="currentColor"
              strokeWidth="2" strokeLinecap="round" aria-hidden="true"><path d="M12 3a9 9 0 1 1-9 9" /></svg>
          </button>
        ) : (
          <button type="submit" aria-label="Send" title="Send (↵)" className="codex-sidebar-send"
            disabled={!available || !ready || checking || decision !== null || !message.text.trim()}>
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"
              strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M12 19V5m-6 6 6-6 6 6" /></svg>
          </button>
        )}
      </form>
    </aside>
  );
}

function ChatPromptText({ prompt }: { prompt: ChatComposerValue }) {
  return chatContextSegments(prompt).map(segment => typeof segment === 'string'
    ? segment.replaceAll(chatContextCharacter, '\uFFFD')
    : <span key={segment.at} role="img" className={chatContextClass} title={segment.label}
        aria-label={`Object reference: ${segment.label}`}>{chatContextTitle(segment.label)}</span>);
}

function Question({ text, prompt, expanded, onExpand }: {
  text: string; prompt?: ChatComposerValue; expanded: boolean; onExpand(expanded: boolean): void;
}) {
  const paragraph = useRef<HTMLParagraphElement>(null);
  const id = useId();
  const [overflowing, setOverflowing] = useState(false);

  useLayoutEffect(() => {
    const element = paragraph.current;
    if (!element) return;
    const measure = () => {
      if (!element.clientWidth) return;
      const lineHeight = Number.parseFloat(getComputedStyle(element).lineHeight);
      setOverflowing(element.scrollHeight > Math.ceil(lineHeight * visibleQuestionLines));
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, [text, prompt]);

  return (
    <div className="codex-sidebar-message codex-sidebar-question" role="group" aria-label="You">
      <strong>You</strong>
      <p id={id} ref={paragraph} data-collapsed={!expanded}>{prompt ? <ChatPromptText prompt={prompt} /> : text}</p>
      {overflowing && <button type="button" aria-controls={id} aria-expanded={expanded}
        onClick={() => onExpand(!expanded)}>{expanded ? 'Show less' : 'Show more'}</button>}
    </div>
  );
}
