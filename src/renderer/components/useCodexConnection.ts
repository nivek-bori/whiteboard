import { useCallback, useEffect, useRef, useState } from 'react';
import { chatScopeKey, type CodexConnection, type CodexReply, type CodexSendOptions } from '../../shared/codex-chat';

type CheckAction = 'connect' | 'chooseBinary';

function failedConnection(detail: string, previous: CodexConnection | null): CodexConnection {
  return { state: 'unavailable', detail, custom: previous?.custom ?? false };
}

/** The installation and its health are window-wide. Each board owns its own send. */
export function useCodexConnection(token: string | undefined, visible: boolean) {
  const [status, setStatus] = useState<CodexConnection | null>(null);
  const [checking, setChecking] = useState(false);
  const [sending, setSending] = useState(false);
  const checkingRef = useRef(false);
  const sends = useRef(new Set<string>());

  const check = useCallback(async (action: CheckAction = 'connect') => {
    if (!token || checkingRef.current || sends.current.size) return;
    checkingRef.current = true;
    setChecking(true);
    try {
      const value = await window.codexChat[action](token);
      if (value) setStatus(value);
    } catch {
      setStatus(previous => failedConnection('Codex connection is unavailable. Try again.', previous));
    } finally {
      checkingRef.current = false;
      setChecking(false);
    }
  }, [token]);

  useEffect(() => {
    if (visible && !status) void check();
  }, [visible, status, check]);

  async function send(source: string, message: string, options?: CodexSendOptions): Promise<CodexReply> {
    const key = chatScopeKey(source, options?.boardPath);
    if (status?.state !== 'ready' || checkingRef.current || sends.current.has(key)) {
      return { kind: 'error', detail: 'Check the Codex connection and try again.' };
    }
    sends.current.add(key);
    setSending(true);
    try {
      let reply: CodexReply;
      try {
        reply = await window.codexChat.send(source, message, options);
      } catch {
        reply = { kind: 'error', detail: 'Couldn’t send the message. Check the connection and try again.', reconnect: true };
      }
      if (reply.kind === 'error' && reply.reconnect) {
        setStatus(previous => failedConnection(reply.detail, previous));
      }
      return reply;
    } finally {
      sends.current.delete(key);
      setSending(sends.current.size > 0);
    }
  }

  return { status, available: Boolean(token), checking, sending, check, send };
}

export type CodexConnectionControls = ReturnType<typeof useCodexConnection>;
