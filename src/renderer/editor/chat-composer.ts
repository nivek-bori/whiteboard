import {
  chatContextCharacter, chatContextSegments, chatContextTitle, checkedChatMention, checkedChatMentions,
  readableChatText, type ChatComposerValue,
} from '../../shared/chat-context';
import { maxWorkspaceChatComposerLength } from '../../shared/workspace-session';
import { readRichText, selectRichRange, type EditorRange } from './rich-text';

export const chatContextClipboard = 'application/x-whiteboard-chat-context';
export const chatContextClass = 'codex-sidebar-context';

function readChip(element: HTMLElement, at: number) {
  if (element.contentEditable !== 'false' || !element.classList.contains(chatContextClass)) return;
  const { id, label, token } = element.dataset;
  return checkedChatMention({ at, id, label, token });
}

export function readChatComposer(editor: HTMLElement) {
  const mentions: ChatComposerValue['mentions'] = [];
  const { text, range } = readRichText(editor, (element, at) => {
    const mention = readChip(element, at);
    if (!mention) return;
    mentions.push(mention);
    return chatContextCharacter;
  });
  return { text, mentions, range };
}

export function selectChatRange(editor: HTMLElement, range: EditorRange) {
  selectRichRange(editor, range, (element, at) => readChip(element, at) ? chatContextCharacter : undefined);
}

function chatFragment(doc: Document, value: ChatComposerValue) {
  const fragment = doc.createDocumentFragment();
  for (const part of chatContextSegments(value)) {
    if (typeof part === 'string') {
      fragment.append(part);
      continue;
    }
    const chip = doc.createElement('span');
    chip.className = chatContextClass;
    chip.contentEditable = 'false';
    chip.dataset.id = part.id;
    chip.dataset.label = part.label;
    chip.dataset.token = part.token;
    chip.title = part.label;
    chip.setAttribute('role', 'img');
    chip.setAttribute('aria-label', `Object reference: ${part.label}`);
    chip.textContent = chatContextTitle(part.label);
    fragment.append(chip);
  }
  return fragment;
}

export function writeChatComposer(editor: HTMLElement, value: ChatComposerValue) {
  editor.replaceChildren(chatFragment(editor.ownerDocument, value));
  if (value.text.endsWith('\n')) editor.append(editor.ownerDocument.createElement('br'));
}

export function insertChatComposer(editor: HTMLElement, value: ChatComposerValue) {
  if (!value.mentions.length) return editor.ownerDocument.execCommand('insertText', false, value.text);
  const fragment = editor.ownerDocument.createElement('div');
  fragment.append(chatFragment(editor.ownerDocument, value));
  // Chromium records insertHTML as one native editing operation.
  return editor.ownerDocument.execCommand('insertHTML', false, fragment.innerHTML);
}

export function copyChatRange(dataTransfer: Pick<DataTransfer, 'setData'>, documentToken: string, value: ChatComposerValue, range: EditorRange) {
  const text = value.text.slice(range.start, range.end);
  const mentions = value.mentions.filter(({ at }) => at >= range.start && at < range.end)
    .map(mention => ({ ...mention, at: mention.at - range.start }));
  const copied = { text, mentions };
  dataTransfer.setData('text/plain', readableChatText(copied, true));
  if (mentions.length) dataTransfer.setData(chatContextClipboard, JSON.stringify({ documentToken, ...copied }));
}

export function pasteChatValue(dataTransfer: Pick<DataTransfer, 'getData'>, documentToken: string): ChatComposerValue | undefined {
  const plain = dataTransfer.getData('text/plain').replace(/\r\n?/g, '\n');
  const encoded = dataTransfer.getData(chatContextClipboard);
  if (encoded) {
    try {
      const payload = JSON.parse(encoded);
      if (payload?.documentToken === documentToken && typeof payload.text === 'string' &&
          Array.isArray(payload.mentions) && payload.mentions.length <= payload.text.length) {
        if (payload.text.length > maxWorkspaceChatComposerLength) return;
        const mentions = checkedChatMentions(payload.text, payload.mentions, payload.text.length);
        const value = { text: payload.text, mentions };
        if (mentions.length === payload.mentions.length && readableChatText(value, true).replace(/\r\n?/g, '\n') === plain) return value;
      }
    } catch { /* An unrelated clipboard payload falls back to its readable text. */ }
  }
  return { text: plain, mentions: [] };
}
