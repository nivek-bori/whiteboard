import { hasOwn } from '../../shared/board';
import { chatContextCharacter, chatContextSegments, type ChatComposerValue } from '../../shared/chat-context';
import type { CodexDraft } from '../../shared/codex-chat';
import { checkedWorkspaceChat, maxWorkspaceChatComposerLength, type WorkspaceChatState } from '../../shared/workspace-session';

export interface QueuedPrompt extends ChatComposerValue {
  id: number;
}

export function captureChatWorkspace(state: WorkspaceChatState, queued: readonly QueuedPrompt[]) {
  let value = { text: state.message, mentions: state.mentions ?? [] };
  for (const prompt of queued) {
    if (value.text.length > maxWorkspaceChatComposerLength) break;
    value = joinChatPrompts(value, [prompt]);
  }
  return checkedWorkspaceChat({ ...state, message: value.text, mentions: value.mentions });
}

export function joinChatPrompts(typed: ChatComposerValue, prompts: readonly ChatComposerValue[]) {
  let { text } = typed;
  const mentions = [...typed.mentions];
  for (const prompt of prompts) {
    if (!prompt.text) continue;
    if (text) text += '\n\n';
    const offset = text.length;
    text += prompt.text;
    for (const mention of prompt.mentions) mentions.push({ ...mention, at: offset + mention.at });
  }
  return { text, mentions };
}

export function trimChatPrompt(value: ChatComposerValue): ChatComposerValue {
  const start = value.text.length - value.text.trimStart().length;
  return { text: value.text.trim(), mentions: value.mentions.map(mention => ({ ...mention, at: mention.at - start })) };
}

export function prepareChatQuestion(value: ChatComposerValue) {
  const question = chatContextSegments(value).map(segment => typeof segment === 'string'
    ? segment.replaceAll(chatContextCharacter, '\uFFFD')
    : `[Object reference ${JSON.stringify({ id: segment.id, label: segment.label }).replaceAll(chatContextCharacter, '\\ufffc')}]`).join('');
  const referenceOnly = value.mentions.length && !value.text.replaceAll(chatContextCharacter, '').trim();
  return { question: referenceOnly ? `Pay special attention to the referenced objects.\n${question}` : question,
    context: [...new Set(value.mentions.map(({ id }) => id))],
    authoredText: value.text };
}

export function describeDraft({ base, candidate }: CodexDraft) {
  const actions = { Added: [] as string[], Updated: [] as string[], Removed: [] as string[] };
  const groups = [['boxes', 'box', 'boxes'], ['arrows', 'connector', 'connectors']] as const;
  let changes = 0;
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
      changes += count;
    }
  }
  const summary = Object.entries(actions).flatMap(([action, counts]) =>
    counts.length ? [`${action} ${counts.join(', ')}`] : [],
  );
  return { summary, changes };
}

export function changeCount(changes: number) {
  return `${changes} ${changes === 1 ? 'change' : 'changes'}`;
}

