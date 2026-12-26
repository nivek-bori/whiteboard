/** Every pre-existing code point must survive in order; insertions may occur anywhere. */
export function preservesText(before: string, after: string): boolean {
  if (before === after || !before) return true;
  if (after.length < before.length) return false;
  const expected = before[Symbol.iterator]();
  let next = expected.next();
  for (const point of after) {
    if (point === next.value) next = expected.next();
    if (next.done) return true;
  }
  return next.done === true;
}

export function typewriterAllowsInput(inputType: string, replacesText: boolean): boolean {
  if (inputType.startsWith('format')) return true;
  if (inputType.startsWith('delete') || inputType.startsWith('history') || inputType === 'insertReplacementText') return false;
  return !replacesText;
}
