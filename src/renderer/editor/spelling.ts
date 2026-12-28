import { readRichText, richTextRange } from './rich-text';

export type SpellingHit = { root: HTMLElement; word: string; start: number; end: number; text: string; version: number };
type Mark = SpellingHit & { range: Range };
type RootState = { text: string; version: number; marks: Mark[] };

const segmenter = new Intl.Segmenter(undefined, { granularity: 'word' });
const highlightName = 'wb-spelling';

export function spellingWords(text: string) {
  return [...segmenter.segment(text)].filter(item => item.isWordLike && item.segment.length <= 128)
    .map(item => ({ word: item.segment, start: item.index, end: item.index + item.segment.length }));
}

export function observeSpelling(container: HTMLElement) {
  const highlight = CSS.highlights.get(highlightName) ?? new Highlight();
  highlight.type = 'spelling-error';
  highlight.priority = 1;
  CSS.highlights.set(highlightName, highlight);
  const states = new Map<HTMLElement, RootState>();
  const cache = new Map<string, boolean>();
  let timer: number | undefined;
  let disposed = false;
  let composing: HTMLElement | null = null;

  function remove(state: RootState) {
    for (const mark of state.marks) highlight.delete(mark.range);
    state.marks = [];
  }

  function update(root: HTMLElement) {
    if (disposed || composing === root || !root.isConnected) return;
    const text = readRichText(root).text;
    const previous = states.get(root);
    if (previous?.text === text && previous.marks.every(mark =>
      root.contains(mark.range.startContainer) && root.contains(mark.range.endContainer) &&
      mark.range.toString() === mark.word)) return;
    if (previous) remove(previous);
    const state: RootState = { text, version: (previous?.version ?? 0) + 1, marks: [] };
    const version = state.version;
    states.set(root, state);
    const words = spellingWords(text);
    const unknown = [...new Set(words.map(item => item.word))].filter(word => !cache.has(word));
    let offset = 0;
    function step() {
      if (disposed || states.get(root) !== state || state.version !== version || !root.isConnected || composing === root) return;
      try {
        if (offset < unknown.length) {
          const batch = unknown.slice(offset, offset + 64);
          const results = window.workspaceShell.checkSpelling(batch);
          if (results.length !== batch.length) return;
          batch.forEach((word, index) => cache.set(word, results[index] === true));
          offset += batch.length;
          if (offset < unknown.length) {
            window.setTimeout(step, 0);
            return;
          }
        }
      } catch {
        return;
      }
      if (readRichText(root).text !== text) {
        update(root);
        return;
      }
      for (const { word, start, end } of words) {
        if (cache.get(word) !== true) continue;
        const range = richTextRange(root, { start, end });
        if (!range) continue;
        const mark = { root, word, start, end, text, version, range };
        state.marks.push(mark);
        highlight.add(range);
      }
    }
    window.setTimeout(step, 0);
  }

  function reconcile() {
    timer = undefined;
    if (disposed) return;
    const roots = new Set(container.querySelectorAll<HTMLElement>('[data-spelling-root]'));
    for (const [root, state] of states) {
      if (roots.has(root)) continue;
      remove(state);
      states.delete(root);
    }
    for (const root of roots) update(root);
  }

  function schedule() {
    if (timer !== undefined) return;
    timer = window.setTimeout(reconcile, 30);
  }
  const observer = new MutationObserver(records => {
    if (records.some(record => record.type === 'characterData' || record.type === 'childList')) schedule();
  });
  observer.observe(container, { childList: true, characterData: true, subtree: true });
  schedule();

  function hit(x: number, y: number): SpellingHit | null {
    for (const [root, state] of states) {
      if (!root.isConnected || state.text !== readRichText(root).text) continue;
      for (const mark of state.marks) {
        if ([...mark.range.getClientRects()].some(rect => x >= rect.left && x <= rect.right && y >= rect.top && y <= rect.bottom)) {
          return { root, word: mark.word, start: mark.start, end: mark.end, text: state.text, version: state.version };
        }
      }
    }
    return null;
  }

  function valid(mark: SpellingHit) {
    return mark.root.isConnected && states.get(mark.root)?.text === mark.text &&
      states.get(mark.root)?.version === mark.version &&
      readRichText(mark.root).text === mark.text &&
      states.get(mark.root)?.marks.some(item => item.start === mark.start && item.end === mark.end && item.word === mark.word);
  }

  return {
    hit, valid,
    compositionStart(root: HTMLElement) {
      composing = root;
      const state = states.get(root);
      if (state) {
        remove(state);
        state.version++;
      }
    },
    compositionEnd(root: HTMLElement) {
      if (composing === root) composing = null;
      const state = states.get(root);
      if (state) {
        state.text = '';
        state.version++;
      }
      schedule();
    },
    refresh(word?: string) {
      if (word) cache.delete(word);
      else cache.clear();
      for (const [root, state] of states) {
        if (word && !state.text.includes(word)) continue;
        remove(state);
        state.text = '';
        state.version++;
      }
      schedule();
    },
    dispose() {
      disposed = true;
      observer.disconnect();
      window.clearTimeout(timer);
      for (const state of states.values()) remove(state);
      states.clear();
    },
  };
}

export type SpellingObserver = ReturnType<typeof observeSpelling>;
