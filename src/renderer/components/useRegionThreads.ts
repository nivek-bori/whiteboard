import { useCallback, useEffect, useRef, useState } from 'react';
import type { Board } from '../../shared/board';
import type { RegionAnchor, RegionThread } from '../../shared/region-chat';
import { followText } from '../../shared/text-anchor';

export function useRegionThreads(token: string | undefined, board: Board | undefined) {
  const [threads, setThreads] = useState<RegionThread[]>([]);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [error, setError] = useState('');
  const current = useRef(token);
  current.current = token;
  const previous = useRef<{token:string;board:Board} | null>(null);
  const request = useRef(0);
  const deleted = useRef(new Set<string>());
  const entries = useRef<RegionThread[]>([]);
  const set = useCallback((rows: RegionThread[]) => { entries.current = rows; setThreads(rows); }, []);

  const update = useCallback((thread: RegionThread) => {
    if (!token || current.current !== token || deleted.current.has(thread.id)) return;
    const rows = entries.current;
    // A turn may finish after the anchor moved. Preserve its newest position.
    const prior = rows.find(row => row.id === thread.id);
    set(prior ? rows.map(row => row === prior ? { ...thread, anchor: prior.anchor } : row) : [...rows, thread]);
  }, [token, set]);

  const remap = useCallback((rows: RegionThread[], before: Board | undefined, after: Board, token: string) => {
    return rows.map(thread => {
      const a = thread.anchor;
      if (a.kind !== 'text' || !Object.hasOwn(after.boxes, a.boxId)) return thread;
      const anchor = followText(a, before?.boxes[a.boxId]?.text, after.boxes[a.boxId].text);
      if (anchor === a) return thread;
      void window.codexChat.updateRegionAnchor(token,thread.id,anchor).catch(() => {
        if (current.current === token) setError('Couldn’t save the updated chat anchor.');
      });
      return {...thread, anchor};
    });
  }, []);

  useEffect(() => {
    request.current++;
    deleted.current.clear();
    set([]); setActiveId(null); setError(''); previous.current = null;
    if (!token) return;
    let valid = true;
    void window.codexChat.listRegions(token).then(rows => {
      if (!valid || current.current !== token) return;
      const existing = new Map(rows.filter(row => !deleted.current.has(row.id)).map(row=>[row.id,row]));
      for (const row of entries.current) existing.set(row.id,row);
      const live = previous.current;
      const merged = [...existing.values()];
      set(live?.token === token ? remap(merged,undefined,live.board,token) : merged);
    }).catch(() => { if (valid) setError('Couldn’t load selection chats.'); });
    return () => { valid = false; };
  }, [token, remap, set]);

  useEffect(() => {
    if (!board || !token) return;
    const before = previous.current?.token === token ? previous.current.board : undefined;
    previous.current = {token, board};
    const rows = remap(entries.current,before,board,token);
    if (rows.some((row,i) => row !== entries.current[i])) set(rows);
  }, [board,token,remap,set]);

  const remember = useCallback((id: string) => {
    const rows = entries.current;
    const thread = rows.find(row => row.id === id);
    if (thread && rows.at(-1) !== thread) set([...rows.filter(row => row !== thread), thread]);
  }, [set]);

  const navigate = useCallback(() => {
    request.current++;
    setActiveId(null);
  }, []);

  const activate = useCallback((id: string) => {
    if (!token || current.current !== token || deleted.current.has(id)) return;
    request.current++;
    setActiveId(id);
    if (entries.current.at(-1)?.id === id) return;
    remember(id);
    void window.codexChat.activateRegion(token, id).catch(() => {
      if (current.current === token) setError('Couldn’t save the selection chat order.');
    });
  }, [token, remember]);

  const open = useCallback(async (anchor: RegionAnchor) => {
    if (!token) return;
    const serial = ++request.current;
    setError('');
    try {
      const thread = await window.codexChat.openRegion(token,anchor);
      if (current.current !== token || deleted.current.has(thread.id)) return;
      update(thread);
      if (serial === request.current) {
        remember(thread.id);
        setActiveId(thread.id);
      }
    } catch {
      if (current.current === token) setError('Couldn’t open the chat for this selection.');
    }
  }, [token, update, remember]);
  const remove = useCallback(async (id: string) => {
    if (!token || current.current !== token) return false;
    try {
      await window.codexChat.deleteRegion(token, id);
      if (current.current !== token) return false;
      deleted.current.add(id);
      set(entries.current.filter(thread => thread.id !== id));
      setActiveId(active => active === id ? null : active);
      return true;
    } catch {
      if (current.current === token) setError('Couldn’t delete the selection chat. If a draft is applying, try again after it finishes.');
      return false;
    }
  }, [token, set]);
  return { threads, remove, active: threads.find(row => row.id === activeId), navigate, activate, update, open, error, setError };
}
