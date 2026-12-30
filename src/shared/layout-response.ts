type Term = { members: { index: number; value: number }[]; stiffness: number };
type Column = { diagonal: number; entries: [number, number][] };

export class ResponseFactor {
  private key?: string;
  private factor?: Column[];

  solve(terms: readonly Term[], force: Float64Array, blocks: readonly number[], size: number) {
    const rows = Array.from({ length: size }, () => new Map<number, number>());
    for (const term of terms) {
      const combined = new Map<number, number>();
      for (const { index, value } of term.members) {
        const block = blocks[index];
        if (block >= 0) combined.set(block, (combined.get(block) ?? 0) + value);
      }
      const entries = [...combined].filter(([, value]) => value !== 0).sort((a, b) => a[0] - b[0]);
      for (let i = 0; i < entries.length; i++) for (let j = i; j < entries.length; j++) {
        const [a, x] = entries[i], [b, y] = entries[j];
        rows[a].set(b, (rows[a].get(b) ?? 0) + x * y * term.stiffness);
      }
    }
    for (const row of rows) for (const value of row.values()) if (!Number.isFinite(value)) return;
    const key = JSON.stringify(rows.map(row => [...row].sort((a, b) => a[0] - b[0])));
    if (key !== this.key || !this.factor) {
      const factor: Column[] = [];
      for (let k = 0; k < size; k++) {
        const diagonal = rows[k].get(k) ?? 0;
        if (!(diagonal > 0) || !Number.isFinite(diagonal)) return;
        const remaining = [...rows[k]].filter(([index, value]) => index > k && value !== 0).sort((a, b) => a[0] - b[0]);
        for (let i = 0; i < remaining.length; i++) for (let j = i; j < remaining.length; j++) {
          const [a, x] = remaining[i], [b, y] = remaining[j];
          const next = (rows[a].get(b) ?? 0) - x / diagonal * y;
          if (!Number.isFinite(next)) return;
          if (next === 0) rows[a].delete(b);
          else rows[a].set(b, next);
        }
        factor.push({ diagonal, entries: remaining.map(([index, value]) => [index, value / diagonal]) });
      }
      this.key = key;
      this.factor = factor;
    }
    const solution = new Float64Array(size);
    for (let index = 0; index < force.length; index++) {
      if (!Number.isFinite(force[index])) return;
      if (blocks[index] >= 0) solution[blocks[index]] += force[index];
    }
    for (let k = 0; k < size; k++) {
      for (const [index, value] of this.factor[k].entries) solution[index] -= value * solution[k];
    }
    for (let k = 0; k < size; k++) solution[k] /= this.factor[k].diagonal;
    for (let k = size - 1; k >= 0; k--) {
      for (const [index, value] of this.factor[k].entries) solution[k] -= value * solution[index];
    }
    if (!solution.every(Number.isFinite)) return;
    return Float64Array.from(blocks, block => block < 0 ? 0 : solution[block]);
  }
}
