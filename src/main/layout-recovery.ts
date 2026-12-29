import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { inflateRawSync } from 'node:zlib';
import { validateActiveBoard, type ActiveBoard } from '../shared/board';
import type { DocumentHead } from '../shared/ipc';
import { sameStructure } from '../shared/subboard';
import type { UntitledHistoryIdentity, WorkspaceSession } from '../shared/workspace-session';

function readJournal<T>(directory: string, read: (db: DatabaseSync) => T): T | undefined {
  const file = join(directory, 'board-history.sqlite');
  if (!existsSync(file)) return;
  const db = new DatabaseSync(file, { readOnly: true });
  try {
    db.exec('BEGIN');
    if (!db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='layout_checkpoint'").get()) return;
    return read(db);
  } finally {
    if (db.isTransaction) db.exec('ROLLBACK');
    db.close();
  }
}

function activeSnapshot(data: Uint8Array): ActiveBoard {
  const board: unknown = JSON.parse(inflateRawSync(data).toString('utf8'));
  validateActiveBoard(board);
  return board;
}

export function findNamedLayoutRecovery(directory: string, path: string, digest: string) {
  return readJournal(directory, db => {
    const retired = db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='layout_recovery_resolution'").get();
    const latest = db.prepare(`SELECT rowid,id,token,board,receipt,head,target_digest FROM layout_checkpoint
      WHERE path=? ORDER BY rowid DESC LIMIT 1`).get(path);
    if (!latest || latest.receipt || (retired && db.prepare('SELECT 1 FROM layout_recovery_resolution WHERE path=? AND token=?')
      .get(path, latest.token))) return;
    const coverage = db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='layout_transfer_coverage'").get();
    const destination = coverage && db.prepare(`SELECT copied.receipt FROM layout_transfer_coverage c
      JOIN layout_checkpoint copied ON copied.id=c.transfer WHERE c.origin_checkpoint=?
      ORDER BY copied.receipt IS NOT NULL DESC LIMIT 1`).get(latest.id);
    if (destination?.receipt) return;
    const { revision } = JSON.parse(String(latest.head)) as DocumentHead;
    const boundary = db.prepare(`SELECT rowid,target_digest FROM layout_checkpoint
      WHERE path=? AND token=? AND json_extract(head,'$.revision')=? AND receipt IS NOT NULL ORDER BY rowid DESC LIMIT 1`)
      .get(path, latest.token, revision);
    const pending = db.prepare(`SELECT predecessor,target_digest FROM layout_checkpoint
      WHERE path=? AND token=? AND json_extract(head,'$.revision')=? AND rowid>? AND rowid<=? ORDER BY rowid`)
      .all(path, latest.token, revision, boundary?.rowid ?? 0, latest.rowid);
    const chain = new Set([boundary?.target_digest ?? pending[0]?.predecessor]);
    for (const row of pending) {
      if (row.target_digest && chain.has(row.predecessor)) chain.add(row.target_digest);
    }
    const transfers = db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='layout_transfer'").get();
    const transfer = !!(transfers && db.prepare('SELECT 1 FROM layout_transfer WHERE checkpoint=?').get(latest.id));
    const prepared = !transfer || (coverage && db.prepare('SELECT 1 FROM layout_transfer_scope WHERE transfer=?').get(latest.id));
    return {
      id: String(latest.id), token: String(latest.token), board: activeSnapshot(latest.board as Uint8Array),
      safePredecessor: !!prepared && chain.has(digest) && !destination, transfer, targetDigest: latest.target_digest as string | null,
    };
  });
}

export function stageRecoveredTransfer(directory: string, path: string, id: string, predecessor: string, digest: string) {
  const db = new DatabaseSync(join(directory, 'board-history.sqlite'));
  try {
    db.exec('PRAGMA busy_timeout=2000; PRAGMA synchronous=FULL');
    const changed = db.prepare(`UPDATE layout_checkpoint SET predecessor=?,target_digest=? WHERE id=? AND path=? AND receipt IS NULL`)
      .run(predecessor, digest, id, path).changes;
    if (!changed) throw new Error('The pending destination transfer changed.');
  } finally { db.close(); }
}

export function recognizeStagedLayout(directory: string, token: string, path: string, digest: string, currentDigest: string, revision: number) {
  return readJournal(directory, db => {
    const row = db.prepare(`SELECT id,head FROM layout_checkpoint cp
      WHERE token=? AND path=? AND target_digest=? AND predecessor=? AND receipt IS NULL AND json_extract(head,'$.revision')=?
        AND rowid > COALESCE((SELECT MAX(old.rowid) FROM layout_checkpoint old
          WHERE old.path=cp.path AND old.token=cp.token AND json_extract(old.head,'$.revision')=? AND old.receipt IS NOT NULL),0)
      ORDER BY rowid DESC LIMIT 1`).get(token, path, digest, currentDigest, revision, revision);
    return row && { id: String(row.id), head: JSON.parse(String(row.head)) as DocumentHead };
  });
}

export function retireNamedLayoutRecovery(directory: string, path: string, token: string) {
  const db = new DatabaseSync(join(directory, 'board-history.sqlite'));
  try {
    db.exec(`PRAGMA busy_timeout=2000; PRAGMA synchronous=FULL;
      CREATE TABLE IF NOT EXISTS layout_recovery_resolution(path TEXT NOT NULL, token TEXT NOT NULL, PRIMARY KEY(path,token));`);
    db.prepare('INSERT OR IGNORE INTO layout_recovery_resolution VALUES(?,?)').run(path, token);
  } finally { db.close(); }
}

export function retireUntitledLayoutRecovery(directory: string, track: string) {
  const db = new DatabaseSync(join(directory, 'board-history.sqlite'));
  try {
    db.exec(`PRAGMA busy_timeout=2000; PRAGMA synchronous=FULL;
      CREATE TABLE IF NOT EXISTS layout_untitled_retired(track TEXT PRIMARY KEY);`);
    db.prepare('INSERT OR IGNORE INTO layout_untitled_retired VALUES(?)').run(track);
  } finally { db.close(); }
}

export function findUntitledLayoutRecovery(directory: string) {
  return readJournal(directory, db => {
    const retired = db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='layout_untitled_retired'").get();
    const coverage = db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='layout_transfer_coverage'").get();
    return db.prepare(`SELECT cp.id,cp.token,cp.board,cp.recovery,cp.target_digest,cp.receipt
    FROM layout_checkpoint cp JOIN track t ON t.id=json_extract(cp.scopes,'$[0].track')
    JOIN recovery r ON r.track=t.id AND r.document=json_extract(cp.recovery,'$.document')
    WHERE cp.path IS NULL AND cp.recovery IS NOT NULL AND t.path IS NULL
      ${retired ? 'AND NOT EXISTS (SELECT 1 FROM layout_untitled_retired r WHERE r.track=t.id)' : ''}
      ${coverage ? 'AND NOT EXISTS (SELECT 1 FROM layout_transfer_coverage c JOIN layout_checkpoint copied ON copied.id=c.transfer WHERE c.origin_checkpoint=cp.id AND copied.receipt IS NOT NULL)' : ''}
      AND cp.rowid=(
      SELECT MAX(c.rowid) FROM layout_checkpoint c WHERE c.path IS NULL AND json_extract(c.scopes,'$[0].track')=t.id)
    ORDER BY cp.rowid`).all().map(row => ({
    id: String(row.id), token: String(row.token), board: activeSnapshot(row.board as Uint8Array),
    recovery: JSON.parse(String(row.recovery)) as UntitledHistoryIdentity,
    targetDigest: String(row.target_digest), receipt: row.receipt as string | null,
  }));
  }) ?? [];
}

export function pendingLayoutWorkspace(directory: string, session?: WorkspaceSession) {
  const saved = session?.documents ?? [];
  const unfiled = findUntitledLayoutRecovery(directory);
  const represented = unfiled.filter(record => saved.some(entry => !('path' in entry) &&
    entry.history?.track === record.recovery.track && sameStructure(entry.board, record.board))).map(record => record.recovery.track);
  const pending = unfiled.some(record => !represented.includes(record.recovery.track)) ||
    saved.some(entry => 'path' in entry && !!findNamedLayoutRecovery(directory, entry.path, ''));
  return { pending, represented };
}
