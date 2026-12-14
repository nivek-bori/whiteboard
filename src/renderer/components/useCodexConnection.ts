import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { CodexConnection, CodexReply, CodexSendOptions } from '../../shared/codex-chat';

type CheckAction = 'connect' | 'chooseBinary';

function failedConnection(detail: string, previous: CodexConnection | null): CodexConnection {
  return { state: 'unavailable', detail, custom: previous?.custom ?? false };
}

export function useCodexConnection(token: string | undefined, visible: boolean) {
  const [status, setStatus] = useState<CodexConnection | null>(null);
  const [checking, setChecking] = useState(false);
  const [sendingToken, setSendingToken] = useState<string | null>(null);
  const currentToken = useRef(token);
  const checkingRef = useRef<{ token: string } | null>(null);
  const sendingRef = useRef<{ token: string } | null>(null);

  useLayoutEffect(() => {
    currentToken.current = token;
    if (checkingRef.current && checkingRef.current.token !== token) {
      // The main process cancels an in-progress probe when the board changes.
      checkingRef.current = null;
      setChecking(false);
      setStatus(null);
    }
  }, [token]);

  const check = useCallback(async (action: CheckAction = 'connect') => {
    if (!token || token !== currentToken.current || checkingRef.current || sendingRef.current?.token === token) return;
    const request = { token };
    checkingRef.current = request;
    setChecking(true);
    try {
      const value = await window.codexChat[action](token);
      if (value && checkingRef.current === request) setStatus(value);
    } catch {
      if (checkingRef.current === request) {
        setStatus((previous) => failedConnection('Codex connection is unavailable. Try again.', previous));
      }
    } finally {
      if (checkingRef.current === request) {
        checkingRef.current = null;
        setChecking(false);
      }
    }
  }, [token]);

  useEffect(() => {
    if (visible && !status) void check();
  }, [visible, status, check]);

  async function send(message: string, options?: CodexSendOptions): Promise<CodexReply> {
    if (!token || token !== currentToken.current || status?.state !== 'ready' ||
      checkingRef.current || sendingRef.current?.token === token) {
      return { kind: 'error', detail: 'Check the Codex connection and try again.' };
    }
    const request = { token };
    sendingRef.current = request;
    setSendingToken(token);
    try {
      let reply: CodexReply;
      try {
        reply = await window.codexChat.send(token, message, options);
      } catch {
        reply = { kind: 'error', detail: 'Couldn’t send the message. Check the connection and try again.', reconnect: true };
      }
      if (reply.kind === 'error' && reply.reconnect && token === currentToken.current) {
        setStatus((previous) => failedConnection(reply.detail, previous));
      }
      return reply;
    } finally {
      if (sendingRef.current === request) {
        sendingRef.current = null;
        setSendingToken(null);
      }
    }
  }

  return {
    status,
    available: Boolean(token),
    checking,
    sending: sendingToken === token,
    check,
    send,
  };
}

export type CodexConnectionControls = ReturnType<typeof useCodexConnection>;
