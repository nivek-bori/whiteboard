const hintDelay = 500;

export function watchPaneShortcuts(target: EventTarget, options: {
  available(): boolean;
  activate(number: number): boolean;
  showHints(visible: boolean): void;
}) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let visible = false;
  let composing = false;
  const keys = new Set<string>();

  function dismiss() {
    clearTimeout(timer);
    if (visible) {
      visible = false;
      options.showHints(false);
    }
  }

  function keyDown(event: KeyboardEvent) {
    keys.add(event.code || event.key);
    const available = options.available() && !composing && !event.defaultPrevented && !event.isComposing && event.keyCode !== 229;
    const command = event.metaKey && !event.altKey && !event.ctrlKey && !event.shiftKey;
    if (event.key === 'Meta' && command && available && keys.size === 1) {
      if (!event.repeat) {
        timer = setTimeout(() => {
          if (!options.available()) return;
          visible = true;
          options.showHints(true);
        }, hintDelay);
      }
      return;
    }
    dismiss();
    if (!available || !command || !/^[1-9]$/.test(event.key)) return;
    if (options.activate(Number(event.key))) event.preventDefault();
  }

  function keyUp(event: KeyboardEvent) {
    keys.delete(event.code || event.key);
    // macOS can omit the keyup of another key pressed while Command is held.
    if (event.key === 'Meta' && !event.metaKey) keys.clear();
    dismiss();
  }

  function compositionStart() { composing = true; dismiss(); }
  function compositionEnd() { composing = false; }
  function blur() { keys.clear(); composing = false; dismiss(); }

  const listeners = { keydown: keyDown, keyup: keyUp, compositionstart: compositionStart,
    compositionend: compositionEnd, pointerdown: dismiss };
  for (const [type, listener] of Object.entries(listeners)) target.addEventListener(type, listener as EventListener, true);
  target.addEventListener('blur', blur);

  return {
    dismiss,
    dispose() {
      clearTimeout(timer);
      for (const [type, listener] of Object.entries(listeners)) target.removeEventListener(type, listener as EventListener, true);
      target.removeEventListener('blur', blur);
    },
  };
}
