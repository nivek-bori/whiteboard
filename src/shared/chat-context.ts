export const chatContextCharacter = '\uFFFC';
const graphemes = new Intl.Segmenter(undefined, { granularity: 'grapheme' });

export interface ChatContextMention {
  at: number;
  id: string;
  label: string;
  token: string;
}

export interface ChatContextInsertion {
  key: number;
  mentions: Omit<ChatContextMention, 'at'>[];
}

export interface ChatComposerValue {
  text: string;
  mentions: ChatContextMention[];
}

export function chatContextTitle(label: string) {
  let title = '';
  let count = 0;
  for (const { segment } of graphemes.segment(label)) {
    title += segment;
    if (++count === 10) break;
  }
  return title;
}

export function checkedChatMention(value: unknown): ChatContextMention | undefined {
  if (!value || typeof value !== 'object') return;
  const { at, id, label, token } = value as Partial<ChatContextMention>;
  if (typeof at !== 'number' || !Number.isSafeInteger(at) || at < 0 ||
      typeof id !== 'string' || !/^[A-Za-z][A-Za-z0-9_-]{0,63}$/.test(id) ||
      typeof token !== 'string' || !/^[A-Za-z0-9_-]{1,128}$/.test(token) ||
      typeof label !== 'string' || !label.trim() || label.length > 131_075) return;
  return { at, id, label, token };
}

export function checkedChatMentions(text: string, value: unknown, maximum: number) {
  if (!Array.isArray(value)) return [];
  const result: ChatContextMention[] = [];
  const offsets = new Set<number>();
  for (const entry of value.slice(0, maximum)) {
    const mention = checkedChatMention(entry);
    if (!mention || text[mention.at] !== chatContextCharacter || offsets.has(mention.at)) continue;
    offsets.add(mention.at);
    result.push(mention);
  }
  return result.sort((a, b) => a.at - b.at);
}

export function chatContextSegments({ text, mentions }: ChatComposerValue): (string | ChatContextMention)[] {
  const segments: (string | ChatContextMention)[] = [];
  let from = 0;
  for (const mention of mentions) {
    if (mention.at > from) segments.push(text.slice(from, mention.at));
    segments.push(mention);
    from = mention.at + 1;
  }
  if (from < text.length) segments.push(text.slice(from));
  return segments;
}

export function readableChatText(value: ChatComposerValue, fullLabel = false) {
  return chatContextSegments(value).map(segment => typeof segment === 'string'
    ? segment
    : `[${fullLabel ? segment.label : chatContextTitle(segment.label)}]`).join('').replaceAll(chatContextCharacter, '\uFFFD');
}
