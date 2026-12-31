import { useCallback, useEffect, useRef, useState } from 'react';
import type { ChatProvider } from '../../shared/chat-provider';
import { chatScopeKey, type CodexConnection, type CodexReply, type CodexSendOptions } from '../../shared/codex-chat';

type CheckAction = 'connect' | 'chooseBinary';

function failedConnection(detail: string, previous: CodexConnection | null): CodexConnection {
  return { state: 'unavailable', detail, custom: previous?.custom ?? false, provider: previous?.provider };
}

/** The installation and its health are window-wide. Each board owns its own send. */
export function useCodexConnection(token: string | undefined, visible: boolean) {
  const [status, setStatus] = useState<CodexConnection | null>(null);
  const [provider, setProvider] = useState<ChatProvider | null>(null);
  const [checking, setChecking] = useState(false);
  const [sending, setSending] = useState(false);
  const checkingRef = useRef(false);
  const changed = useRef(false);
  useEffect(() => {
    let initial = true;
    const unsubscribe = window.chatProvider.onChange(next => {
      initial = false;
      changed.current = true;
      setProvider(next);
      setStatus(null);
    });
    void window.chatProvider.get().then(next => { if (initial) setProvider(next); }).catch(() => {});
    return () => { initial = false; unsubscribe(); };
  }, []);
  const sends = useRef(new Set<string>());

  const check = useCallback(async (action: CheckAction = 'connect') => {
    if (!token || checkingRef.current || sends.current.size) return;
    changed.current = false;
    checkingRef.current = true;
    setChecking(true);
    try {
      const value = await window.codexChat[action](token);
      if (value && !changed.current) setStatus(value);
    } catch {
      if (!changed.current) setStatus(previous => failedConnection('Chat connection is unavailable. Try again.', previous));
    } finally {
      checkingRef.current = false;
      setChecking(false);
    }
  }, [token]);

  useEffect(() => {
    if ((visible || changed.current) && !status && !sending && !checking) void check();
  }, [visible, status, check, checking, sending, provider]);

  async function send(source: string, message: string, options?: CodexSendOptions): Promise<CodexReply> {
    const key = chatScopeKey(source, options?.boardPath);
    if (status?.state !== 'ready' || checkingRef.current || sends.current.has(key)) {
      return { kind: 'error', detail: 'Check the chat connection and try again.' };
    }
    sends.current.add(key);
    setSending(true);
    try {
      let reply: CodexReply;
      try {
        reply = await window.codexChat.send(source, message, { ...options, provider: status.provider ?? 'codex' });
      } catch {
        reply = { kind: 'error', detail: 'Couldn’t send the message. Check the connection and try again.', reconnect: true };
      }
      if (reply.kind === 'error' && reply.reconnect && !changed.current) {
        setStatus(previous => failedConnection(reply.detail, previous));
      }
      return reply;
    } finally {
      sends.current.delete(key);
      setSending(sends.current.size > 0);
    }
  }

  return { provider, status, available: Boolean(token), checking, sending, check, send };
}

export type CodexConnectionControls = ReturnType<typeof useCodexConnection>;
