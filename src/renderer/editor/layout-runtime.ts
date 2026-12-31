import { layoutMetrics, recordLayoutMetric } from './layout-metrics';
import { BOARD_COORDINATE_LIMIT, hasOwn, validateActiveBoard, type ActiveBoard } from '../../shared/board';
import type { ActionAck, DurabilityAck, LayoutBinding, PoseAck, PositionMap, SaveTarget, ScopePath, SealAck, TransactionRejection } from '../../shared/ipc';
import { LAYOUT_STEP, LayoutPhysics, type LayoutOrder, type LayoutSize, type LayoutTopologyEdit } from '../../shared/layout-physics';

type TextUpdate = { id: string; phase: 'update' };
type ReleaseInput = { requestId: string; transactionId: string; board: ActiveBoard; textEdit?: TextUpdate };
type PoseInput = { requestId: string; binding: LayoutBinding; sequence: number; positions: PositionMap };
type SealInput = { requestId: string; transactionId: string; binding?: LayoutBinding; sequence: number };
type MutationAck = ActionAck | PoseAck | SealAck | TransactionRejection;

export interface LayoutPersistencePort {
  release(input: ReleaseInput): Promise<ActionAck | TransactionRejection>;
  pose(input: PoseInput): Promise<PoseAck | TransactionRejection>;
  seal(input: SealInput): Promise<SealAck | TransactionRejection>;
  durable(target: SaveTarget): Promise<DurabilityAck>;
}
export interface LayoutClock {
  now(): number;
  requestFrame(callback: () => void): () => void;
}
export interface LayoutScope { token: string; path: ScopePath }
export type LayoutBarrierReason = 'next-action' | 'save' | 'close' | 'background' | 'history' | 'text-start' | 'text-finish' | 'escape';
export type LayoutBarrierResult = { status: 'complete'; target?: SaveTarget } | { status: 'blocked'; message: string };
export interface LayoutFrame {
  epoch: string;
  settled: boolean;
  positions: PositionMap;
  sizes: ReadonlyMap<string, LayoutSize>;
  fixedWidths: ReadonlySet<string>;
  orderPreview: readonly LayoutOrder[];
}
interface LayoutView { id: string; publish(frame: LayoutFrame): void; endCapture?(): void }
interface LayoutMeasurement {
  scope: LayoutScope;
  epoch: string;
  pane: string;
  identity: number;
  sizes: ReadonlyMap<string, LayoutSize>;
}
interface LayoutEdit {
  cause: 'topology' | 'geometry';
  affectedIds: readonly string[];
  sizes?: ReadonlyMap<string, LayoutSize>;
  textEdit?: TextUpdate;
  pinnedIds?: readonly string[];
}
type Request = { kind: 'action'; input: ReleaseInput } | { kind: 'layoutPose'; input: PoseInput } | { kind: 'layoutSeal'; input: SealInput };
interface Held {
  pane: string;
  ids: ReadonlySet<string>;
  sizes: ReadonlyMap<string, LayoutSize>;
  board: ActiveBoard;
  kind: 'move' | 'geometry';
  geometryActive: boolean;
}
interface Settlement {
  id: string;
  released: ActiveBoard;
  latest: PositionMap;
  acknowledged: PositionMap;
  binding?: LayoutBinding;
  sequence: number;
  lastCheckpoint: number;
  frozen: boolean;
  request?: Request;
  pending?: Promise<void>;
  failure?: { message: string; retry: TransactionRejection['retry'] };
}

const MAX_STEPS = 8;
const CHECKPOINT_MS = 100;
const emptyPositions: PositionMap = Object.freeze(Object.create(null));
const rootList = (component: string) => JSON.stringify([component]);
const childList = (component: string, parent: string) => JSON.stringify([component, parent]);
const errorMessage = (error: unknown): string => error instanceof Error ? error.message : String(error);

export function layoutScopeKey({ token, path }: LayoutScope): string {
  return JSON.stringify([token, path]);
}
function sameIds(a: readonly string[], b: readonly string[]): boolean {
  return a.length === b.length && a.every((id, i) => id === b[i]);
}
function samePositions(a: PositionMap, b: PositionMap): boolean {
  const ids = Object.keys(a);
  return ids.length === Object.keys(b).length && ids.every(id => a[id].x === b[id]?.x && a[id].y === b[id]?.y);
}
function difference(released: ActiveBoard, latest: PositionMap): PositionMap {
  return Object.fromEntries(Object.entries(latest).filter(([id, point]) => {
    const baseline = released.boxes[id];
    return baseline && (point.x !== baseline.x || point.y !== baseline.y);
  }));
}

function patchBoard(board: ActiveBoard, positions: PositionMap, order: readonly LayoutOrder[]): ActiveBoard {
  let boxes = board.boxes;
  for (const [id, point] of Object.entries(positions)) {
    const box = board.boxes[id];
    if (!box || box.x === point.x && box.y === point.y) continue;
    if (boxes === board.boxes) boxes = { ...boxes };
    boxes[id] = { ...box, ...point };
  }
  if (!order.length) return boxes === board.boxes ? board : { ...board, boxes };
  const lists = new Map(order.map(list => [list.id, list.members]));
  const trees = { ...board.trees };
  for (const [id, tree] of Object.entries(trees)) {
    if (tree.layout !== 'tree') continue;
    const roots = lists.get(rootList(id)) ?? tree.order.roots;
    const children = Object.fromEntries(Object.entries(tree.order.children).map(([parent, members]) =>
      [parent, [...(lists.get(childList(id, parent)) ?? members)]]));
    trees[id] = { ...tree, order: { roots: [...roots], children } };
  }
  return { ...board, boxes, trees };
}

export class LayoutRuntime {
  readonly scope: LayoutScope;
  private readonly views = new Map<string, LayoutView>();
  private readonly usedEpochs = new Set<string>();
  private readonly durabilityWaits = new Set<symbol>();
  private sizes = new Map<string, LayoutSize>();
  private measurements = new Map<string, number>();
  private measurementOwner?: string;
  private board!: ActiveBoard;
  private engine!: LayoutPhysics;
  private frame!: LayoutFrame;
  private sizeSnapshot?: ReadonlyMap<string, LayoutSize>;
  private widthBoard?: ActiveBoard;
  private fixedWidths = new Set<string>();
  private epoch = '';
  private port!: LayoutPersistencePort;
  private held?: Held;
  private settlement?: Settlement;
  private saveTarget?: SaveTarget;
  private frameTicket?: { cancel?: () => void };
  private lastFrameTime?: number;
  private accumulator = 0;
  private disposed = false;

  constructor(scope: LayoutScope, private readonly clock: LayoutClock) {
    this.scope = { token: scope.token, path: [...scope.path] };
  }

  get status(): 'idle' | 'held' | 'release-pending' | 'settling' | 'sealing' {
    if (this.held) return 'held';
    if (!this.settlement) return 'idle';
    if (this.settlement.frozen) return 'sealing';
    return this.settlement.request?.kind === 'action' ? 'release-pending' : 'settling';
  }

  get sleeping(): boolean {
    return !this.engine || this.engine.sleeping;
  }

  install(board: ActiveBoard, sizes: ReadonlyMap<string, LayoutSize>, epoch: string, port: LayoutPersistencePort): void {
    if (this.disposed || !epoch || this.usedEpochs.has(epoch)) throw new Error('A fresh layout epoch is required');
    validateActiveBoard(board);
    this.usedEpochs.add(epoch);
    const input = this.held?.pane;
    this.stopFrames();
    this.epoch = epoch;
    this.port = port;
    this.held = undefined;
    this.settlement = undefined;
    this.saveTarget = undefined;
    this.durabilityWaits.clear();
    this.measurementOwner = undefined;
    this.measurements.clear();
    this.sizes.clear();
    this.sizeSnapshot = undefined;
    this.updateSizes(sizes, board);
    this.board = board;
    this.engine = this.createEngine(board);
    this.publish();
    if (input !== undefined) this.views.get(input)?.endCapture?.();
  }

  subscribe(view: LayoutView): () => Promise<LayoutBarrierResult> {
    if (this.disposed || this.views.has(view.id)) throw new Error('Invalid layout view');
    this.views.set(view.id, view);
    if (this.frame) view.publish(this.frame);
    this.schedule();
    return async () => {
      if (this.views.get(view.id) !== view) return { status: 'complete' };
      if (this.held?.pane === view.id) this.cancel();
      this.views.delete(view.id);
      this.measurements.delete(view.id);
      if (this.measurementOwner === view.id) this.measurementOwner = undefined;
      return this.views.size ? { status: 'complete' } : this.finish('close');
    };
  }

  measure(report: LayoutMeasurement, cause: 'restore' | 'edit'): boolean {
    if (this.disposed || report.epoch !== this.epoch || report.scope.token !== this.scope.token
      || !sameIds(report.scope.path, this.scope.path) || !this.views.has(report.pane)
      || !Number.isSafeInteger(report.identity) || report.identity <= (this.measurements.get(report.pane) ?? -1)) return false;
    const held = this.held;
    if ((held?.pane ?? this.measurementOwner ?? report.pane) !== report.pane || cause === 'edit' && !held) return false;
    this.measurements.set(report.pane, report.identity);
    if (!held) this.measurementOwner = report.pane;
    const sizes = cause === 'edit' ? new Map([...report.sizes].filter(([id]) => held!.ids.has(id))) : report.sizes;
    const changed = this.updateSizes(sizes, this.board);
    if (!changed.size) return false;
    if (cause === 'restore') this.engine.registerSizes(changed);
    else if (held?.kind === 'geometry') {
      this.activateHeldGeometry(held);
      this.engine.registerSizes(changed);
      this.schedule();
    } else {
      for (const [id, size] of changed) this.engine.pin(id, this.frame.positions[id], size);
      this.engine.updateDragOrder();
      this.schedule();
    }
    this.publish();
    return true;
  }

  begin(pane: string, selectedIds: Iterable<string>, kind: Held['kind'] = 'move'): boolean {
    if (!this.engine || this.disposed || this.held || this.settlement || this.durabilityWaits.size || !this.views.has(pane)) return false;
    const ids = new Set([...selectedIds].filter(id => hasOwn(this.board.boxes, id)));
    if (!ids.size) return false;
    this.held = { pane, ids, sizes: new Map(this.sizes), board: this.board, kind, geometryActive: false };
    if (kind === 'move') {
      this.engine.beginDrag(ids);
      for (const id of ids) this.engine.pin(id, this.frame.positions[id]);
    }
    this.publish();
    this.schedule();
    return true;
  }

  pin(pane: string, points: PositionMap, board?: ActiveBoard, sizes?: ReadonlyMap<string, LayoutSize>): boolean {
    const held = this.held;
    if (held?.pane !== pane) return false;
    const entries = Object.entries(points);
    if (!entries.every(([id, { x, y }]) => held.ids.has(id)
      && Math.abs(x) <= BOARD_COORDINATE_LIMIT && Math.abs(y) <= BOARD_COORDINATE_LIMIT)) return false;
    if (board) held.board = board;
    if (sizes && held.kind === 'geometry') {
      const changes = this.updateSizes(new Map([...sizes].filter(([id]) => held.ids.has(id))), this.board);
      if (changes.size) {
        this.activateHeldGeometry(held);
        this.engine.registerSizes(changes);
      }
    }
    for (const [id, point] of entries) {
      const current = this.frame.positions[id];
      if (current.x === point.x && current.y === point.y) continue;
      if (held.kind === 'geometry') this.activateHeldGeometry(held);
      this.engine.pin(id, point);
    }
    this.engine.updateDragOrder();
    this.publish();
    this.schedule();
    return true;
  }

  cancel(pane?: string): boolean {
    const held = this.held;
    if (!held || pane !== undefined && held.pane !== pane) return false;
    this.held = undefined;
    this.stopFrames();
    this.sizes = new Map(held.sizes);
    this.sizeSnapshot = undefined;
    this.engine = this.createEngine(this.board);
    this.publish();
    this.views.get(held.pane)?.endCapture?.();
    return true;
  }

  release(pane: string, board?: ActiveBoard): boolean {
    const held = this.held;
    if (held?.pane !== pane) return false;
    this.engine.updateDragOrder();
    const released = patchBoard(board ?? held.board, this.framePositions(), this.engine.orderLists());
    this.held = undefined;
    const settlement = this.startSettlement(released);
    if (held.kind === 'move' || held.geometryActive) this.engine.release();
    this.publish();
    this.pump(settlement);
    this.views.get(pane)?.endCapture?.();
    this.schedule();
    return true;
  }

  edit(after: ActiveBoard, edit: LayoutEdit): boolean {
    if (!this.engine || this.disposed || this.held || this.settlement || this.durabilityWaits.size) return false;
    validateActiveBoard(after);
    if (edit.cause === 'topology') {
      const ids = new Set(edit.affectedIds);
      for (const id of Object.keys(this.board.boxes)) if (!hasOwn(after.boxes, id)) ids.add(id);
      for (const id of Object.keys(after.boxes)) if (!hasOwn(this.board.boxes, id)) ids.add(id);
      const captured = this.engine.captureTopologyEdit(ids);
      for (const id of this.sizes.keys()) {
        if (!hasOwn(after.boxes, id)) {
          this.sizes.delete(id);
          this.sizeSnapshot = undefined;
        }
      }
      if (edit.sizes) this.updateSizes(edit.sizes, after);
      this.engine = this.createEngine(after, captured);
    } else {
      this.engine.wakeForEdit(edit.affectedIds);
      if (edit.sizes) this.engine.registerSizes(this.updateSizes(edit.sizes, after));
      for (const [id, point] of Object.entries(after.boxes)) {
        const current = this.frame.positions[id];
        if (current && (current.x !== point.x || current.y !== point.y)) this.engine.pin(id, { x: point.x, y: point.y });
      }
      this.engine.release();
    }
    for (const id of edit.pinnedIds ?? []) {
      if (hasOwn(after.boxes, id)) {
        const { x, y } = after.boxes[id];
        this.engine.pin(id, { x, y });
      }
    }
    const settlement = this.startSettlement(patchBoard(after, this.framePositions(), this.engine.orderLists()), edit.textEdit);
    this.publish();
    this.pump(settlement);
    this.schedule();
    return true;
  }

  advance(elapsed: number): number {
    if (!this.engine || this.disposed || this.engine.sleeping || this.settlement?.frozen || !Number.isFinite(elapsed)) return 0;
    this.accumulator = Math.min(MAX_STEPS * LAYOUT_STEP, this.accumulator + Math.max(0, elapsed));
    let steps = 0;
    let tickMs = 0;
    const metrics = layoutMetrics();
    const settlement = this.settlement;
    while (!this.engine.sleeping && this.accumulator + 1e-10 >= LAYOUT_STEP && steps < MAX_STEPS) {
      this.accumulator = Math.max(0, this.accumulator - LAYOUT_STEP);
      const began = metrics ? performance.now() : 0;
      this.engine.tick();
      if (metrics) tickMs += performance.now() - began;
      steps++;
      if (settlement && !settlement.binding && !settlement.request && !settlement.pending) {
        settlement.latest = this.framePositions();
        this.pump(settlement);
      }
    }
    if (steps) {
      if (metrics) recordLayoutMetric(metrics, 'tick', tickMs, steps);
      this.publish();
    }
    if (settlement && this.settlement === settlement) {
      settlement.latest = this.frame.positions;
      if (this.engine.sleeping) this.freeze(settlement);
      this.pump(settlement);
    }
    if (this.engine.sleeping) this.stopFrames();
    return steps;
  }

  async finish(reason: LayoutBarrierReason): Promise<LayoutBarrierResult> {
    if (this.disposed) return { status: 'blocked', message: 'Layout scope was disposed' };
    const epoch = this.epoch;
    const held = this.held;
    if (held) {
      if (reason === 'save') this.release(held.pane);
      else this.cancel(held.pane);
    }
    const settlement = this.settlement;
    if (settlement) {
      this.freeze(settlement);
      if (settlement.failure?.retry === 'same-request') settlement.failure = undefined;
      this.pump(settlement);
      while (this.settlement === settlement && settlement.pending) await settlement.pending;
      if (this.disposed || this.epoch !== epoch) return { status: 'blocked', message: 'Layout scope changed' };
      if (settlement.failure) return { status: 'blocked', message: settlement.failure.message };
    }
    const target = this.saveTarget;
    if (target && (reason === 'save' || reason === 'close' || reason === 'background')) {
      const wait = Symbol();
      this.durabilityWaits.add(wait);
      try {
        const receipt = await this.port.durable(target);
        if (this.disposed || this.epoch !== epoch || this.saveTarget !== target || this.settlement || this.held) {
          return { status: 'blocked', message: 'Layout save target changed' };
        }
        if (receipt.target.token !== target.token || receipt.target.checkpointId !== target.checkpointId
          || receipt.target.head.revision !== target.head.revision || receipt.target.head.generation !== target.head.generation) {
          return { status: 'blocked', message: 'Layout save target did not match its receipt' };
        }
        if (receipt.status !== 'durable') return { status: 'blocked', message: receipt.message };
      } catch (error) {
        return { status: 'blocked', message: errorMessage(error) };
      } finally {
        this.durabilityWaits.delete(wait);
      }
    }
    return { status: 'complete', target };
  }

  retryAfterHeadResolution(): boolean {
    const settlement = this.settlement;
    const request = settlement?.request;
    if (!settlement || !request || settlement.failure?.retry !== 'resolve-head') return false;
    const requestId = crypto.randomUUID();
    settlement.request = { ...request, input: { ...request.input, requestId } } as Request;
    settlement.failure = undefined;
    this.pump(settlement);
    return true;
  }

  dispose(): void {
    const input = this.held?.pane;
    this.disposed = true;
    this.stopFrames();
    this.held = undefined;
    this.settlement = undefined;
    this.durabilityWaits.clear();
    if (input !== undefined) this.views.get(input)?.endCapture?.();
    this.views.clear();
  }

  private createEngine(board: ActiveBoard, edit?: LayoutTopologyEdit): LayoutPhysics {
    const boxes = Object.entries(board.boxes).map(([id, box]) => ({
      id, x: box.x, y: box.y, ...(this.sizes.get(id) ?? { w: box.width ?? 20, h: 20 }),
    }));
    const modes = new Map<string, 'tree' | 'graph' | 'none'>();
    const order: LayoutOrder[] = [];
    for (const [id, tree] of Object.entries(board.trees ?? {})) {
      for (const member of tree.members) modes.set(member, tree.layout);
      if (tree.layout === 'tree') {
        order.push({ id: rootList(id), members: [...tree.order.roots] });
        for (const [parent, members] of Object.entries(tree.order.children)) {
          order.push({ id: childList(id, parent), members: [...members] });
        }
      }
    }
    const edges = Object.values(board.arrows).map(({ from, to }) => ({ from, to, mode: modes.get(from)! }));
    return new LayoutPhysics(boxes, edges, order, edit);
  }

  private activateHeldGeometry(held: Held): void {
    if (held.geometryActive) return;
    held.geometryActive = true;
    this.engine.wakeForEdit(held.ids);
    for (const id of held.ids) this.engine.pin(id, this.frame.positions[id]);
  }

  private updateSizes(sizes: ReadonlyMap<string, LayoutSize>, board: ActiveBoard): Map<string, LayoutSize> {
    const changed = new Map<string, LayoutSize>();
    for (const [id, size] of sizes) {
      if (!hasOwn(board.boxes, id) || !Number.isFinite(size.w) || !Number.isFinite(size.h) || size.w <= 0 || size.h <= 0) continue;
      const previous = this.sizes.get(id);
      if (previous?.w === size.w && previous.h === size.h) continue;
      const copy = { w: size.w, h: size.h };
      this.sizes.set(id, copy);
      changed.set(id, copy);
    }
    if (changed.size) this.sizeSnapshot = undefined;
    return changed;
  }

  private framePositions(): PositionMap {
    return Object.fromEntries(this.engine.boxes().map(({ id, x, y }) => [id, { x, y }]));
  }

  private publish(): void {
    const metrics = layoutMetrics();
    const began = metrics ? performance.now() : 0;
    const settled = !this.held && this.sleeping;
    const positions = this.framePositions();
    const orderPreview = this.engine.orderLists();
    const sizes = this.sizeSnapshot ??= new Map(this.sizes);
    const widthBoard = this.held?.board ?? this.board;
    if (this.widthBoard !== widthBoard) {
      this.widthBoard = widthBoard;
      const fixed = Object.keys(widthBoard.boxes).filter(id => widthBoard.boxes[id].width !== undefined);
      if (fixed.length !== this.fixedWidths.size || fixed.some(id => !this.fixedWidths.has(id))) {
        this.fixedWidths = new Set(fixed);
      }
    }
    const previous = this.frame;
    if (previous?.epoch === this.epoch && previous.settled === settled && previous.sizes === sizes && previous.fixedWidths === this.fixedWidths && samePositions(previous.positions, positions)
      && (previous.orderPreview === orderPreview || previous.orderPreview.length === orderPreview.length
        && previous.orderPreview.every((list, i) => list.id === orderPreview[i].id && sameIds(list.members, orderPreview[i].members)))) return;
    this.frame = { epoch: this.epoch, settled, positions, sizes, fixedWidths: this.fixedWidths, orderPreview };
    for (const view of this.views.values()) view.publish(this.frame);
    if (metrics) recordLayoutMetric(metrics, 'publication', performance.now() - began, this.views.size);
  }

  private schedule(): void {
    if (!this.views.size || this.sleeping || this.frameTicket || this.disposed || this.settlement?.frozen) return;
    this.lastFrameTime ??= this.clock.now();
    const ticket: { cancel?: () => void } = {};
    this.frameTicket = ticket;
    ticket.cancel = this.clock.requestFrame(() => {
      if (this.frameTicket !== ticket) return;
      this.frameTicket = undefined;
      const now = this.clock.now();
      const elapsed = (now - this.lastFrameTime!) / 1000;
      this.lastFrameTime = now;
      this.advance(elapsed);
      this.schedule();
    });
  }

  private stopFrames(): void {
    const ticket = this.frameTicket;
    this.frameTicket = undefined;
    ticket?.cancel?.();
    this.lastFrameTime = undefined;
    this.accumulator = 0;
  }

  private startSettlement(board: ActiveBoard, textEdit?: TextUpdate): Settlement {
    const id = crypto.randomUUID();
    const settlement: Settlement = {
      id, released: board, latest: this.framePositions(), acknowledged: emptyPositions,
      sequence: 0, lastCheckpoint: -Infinity, frozen: false,
      request: { kind: 'action', input: { requestId: crypto.randomUUID(), transactionId: id, board, ...(textEdit && { textEdit }) } },
    };
    this.board = board;
    this.settlement = settlement;
    return settlement;
  }

  private freeze(settlement: Settlement): void {
    if (settlement.frozen) return;
    settlement.frozen = true;
    this.stopFrames();
    settlement.latest = this.framePositions();
    this.board = patchBoard(this.board, settlement.latest, this.engine.orderLists());
    this.engine = this.createEngine(this.board);
    this.publish();
  }

  private pump(settlement: Settlement): void {
    if (this.settlement !== settlement || settlement.pending || settlement.failure) return;
    if (!settlement.request) {
      const cumulative = difference(settlement.released, settlement.latest);
      if (!settlement.binding && Object.keys(cumulative).length) {
        const board = patchBoard(settlement.released, cumulative, []);
        settlement.released = board;
        settlement.request = {
          kind: 'action', input: { requestId: crypto.randomUUID(), transactionId: settlement.id, board },
        };
      } else if (settlement.binding && !samePositions(settlement.acknowledged, cumulative)) {
        if (!settlement.frozen && this.clock.now() - settlement.lastCheckpoint < CHECKPOINT_MS) return;
        settlement.lastCheckpoint = this.clock.now();
        settlement.request = {
          kind: 'layoutPose', input: { requestId: crypto.randomUUID(), binding: settlement.binding,
            sequence: settlement.sequence + 1, positions: cumulative },
        };
      } else if (settlement.frozen) {
        settlement.request = {
          kind: 'layoutSeal', input: { requestId: crypto.randomUUID(), transactionId: settlement.id,
            sequence: settlement.sequence, ...(settlement.binding && { binding: settlement.binding }) },
        };
      } else return;
    }
    settlement.pending = this.send(settlement, settlement.request);
  }

  private async send(settlement: Settlement, request: Request): Promise<void> {
    let ack: MutationAck;
    try {
      switch (request.kind) {
        case 'action': ack = await this.port.release(request.input); break;
        case 'layoutPose': ack = await this.port.pose(request.input); break;
        case 'layoutSeal': ack = await this.port.seal(request.input); break;
      }
    } catch (error) {
      await Promise.resolve();
      if (this.settlement === settlement) {
        settlement.pending = undefined;
        settlement.failure = { message: errorMessage(error), retry: 'same-request' };
      }
      return;
    }
    if (this.settlement !== settlement) return;
    settlement.pending = undefined;
    if (ack.requestId !== request.input.requestId) {
      settlement.failure = { message: 'Layout acknowledgement request did not match', retry: 'same-request' };
      return;
    }
    if (ack.status === 'rejected') {
      settlement.failure = ack;
      return;
    }
    if (!this.accept(settlement, request, ack)) {
      settlement.failure = { message: 'Layout acknowledgement scope or frame did not match', retry: 'same-request' };
      return;
    }
    this.saveTarget = ack.save;
    settlement.request = undefined;
    if (ack.kind === 'layoutSeal') this.settlement = undefined;
    else {
      if (this.engine.sleeping) this.freeze(settlement);
      this.pump(settlement);
    }
  }

  private accept(settlement: Settlement, request: Request, ack: Exclude<MutationAck, TransactionRejection>): boolean {
    if (ack.save.token !== this.scope.token) return false;
    const matches = (binding: LayoutBinding) => binding.epoch === this.epoch
      && binding.transactionId === settlement.id && sameIds(binding.path, this.scope.path);
    if (request.kind === 'action' && ack.kind === 'action') {
      if (ack.binding && (!ack.changed || !matches(ack.binding))) return false;
      settlement.binding = ack.binding;
      return true;
    }
    if (request.kind === 'layoutPose' && ack.kind === 'layoutPose') {
      const input = request.input;
      if (!matches(ack.binding) || ack.binding.track !== input.binding.track || ack.binding.frame !== input.binding.frame
        || ack.sequence !== input.sequence) return false;
      settlement.sequence = ack.sequence;
      settlement.acknowledged = input.positions;
      return true;
    }
    return request.kind === 'layoutSeal' && ack.kind === 'layoutSeal'
      && ack.layout.epoch === this.epoch && ack.layout.transactionId === settlement.id
      && sameIds(ack.path, this.scope.path) && ack.sequence === request.input.sequence;
  }
}
