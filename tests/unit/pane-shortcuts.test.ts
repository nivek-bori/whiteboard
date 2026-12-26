import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { watchPaneShortcuts } from '../../src/renderer/components/pane-shortcuts';

function setup() {
  const target = new EventTarget();
  const available = vi.fn(() => true);
  const activate = vi.fn((number: number) => number <= 3);
  const showHints = vi.fn();
  const watcher = watchPaneShortcuts(target, { available, activate, showHints });
  function key(type: 'keydown' | 'keyup', key: string, options: Partial<KeyboardEvent> = {}) {
    const event = Object.assign(new Event(type, { cancelable: true }), { key, metaKey: true, ...options });
    target.dispatchEvent(event);
    return event;
  }
  return { target, available, activate, showHints, key, ...watcher };
}

describe('pane keyboard shortcuts', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it('reveals hints after 500 ms of Command alone and hides them on release', () => {
    const { key, showHints } = setup();
    expect(key('keydown', 'Meta').defaultPrevented).toBe(false);
    vi.advanceTimersByTime(499);
    expect(showHints).not.toHaveBeenCalled();
    key('keydown', 'Meta', { repeat: true });
    vi.advanceTimersByTime(1);
    expect(showHints).toHaveBeenCalledExactlyOnceWith(true);
    key('keyup', 'Meta', { metaKey: false });
    expect(showHints.mock.calls).toEqual([[true], [false]]);
  });

  it.each(['shortcut', 'native shortcut', 'blur', 'composition'])(
    'dismisses pending and visible hints on %s', (reason) => {
      const { target, key, dismiss, showHints } = setup();
      const cancel = () => {
        if (reason === 'shortcut') key('keydown', 'a');
        else if (reason === 'native shortcut') dismiss();
        else target.dispatchEvent(new Event(reason === 'blur' ? 'blur' : 'compositionstart'));
      };
      key('keydown', 'Meta');
      cancel();
      vi.advanceTimersByTime(500);
      expect(showHints).not.toHaveBeenCalled();
      key('keyup', 'Meta', { metaKey: false });
      target.dispatchEvent(new Event('compositionend'));
      key('keydown', 'Meta');
      vi.advanceTimersByTime(500);
      cancel();
      expect(showHints.mock.calls).toEqual([[true], [false]]);
    },
  );

  it('activates only available Command numbers and leaves other native input alone', () => {
    const { target, available, activate, key, showHints } = setup();
    expect(key('keydown', '3').defaultPrevented).toBe(true);
    expect(key('keydown', '9').defaultPrevented).toBe(false);
    expect(key('keydown', '0').defaultPrevented).toBe(false);
    expect(key('keydown', 'a').defaultPrevented).toBe(false);
    expect(key('keydown', '1', { metaKey: false, ctrlKey: true }).defaultPrevented).toBe(false);
    expect(key('keydown', '1', { shiftKey: true }).defaultPrevented).toBe(false);
    expect(key('keydown', '1', { isComposing: true }).defaultPrevented).toBe(false);
    target.dispatchEvent(new Event('compositionstart'));
    expect(key('keydown', '1').defaultPrevented).toBe(false);
    target.dispatchEvent(new Event('compositionend'));
    key('keyup', 'Meta', { metaKey: false });
    key('keydown', 'Meta');
    available.mockReturnValue(false);
    vi.advanceTimersByTime(500);
    expect(showHints).not.toHaveBeenCalled();
    expect(key('keydown', '1').defaultPrevented).toBe(false);
    expect(activate.mock.calls).toEqual([[3], [9]]);
  });
});
