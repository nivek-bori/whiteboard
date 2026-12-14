#!/usr/bin/env node
const { readFileSync, realpathSync, writeFileSync } = require('node:fs');
const { basename, dirname } = require('node:path');

const args = process.argv.slice(2);
if (args[0] === 'exec' && args[1] === '--help') {
  console.log('--ephemeral --ignore-user-config --output-schema');
  return;
}
if (args.length === 1 && args[0] === '--help') {
  console.log('--no-daemon');
  return;
}
if (args[0] === 'login' && args[1] === 'status') {
  if (basename(process.argv[1]).includes('signed-out')) {
    console.error('Not logged in');
    process.exitCode = 1;
  } else {
    console.error('Logged in using ChatGPT');
  }
  return;
}

const required = ['--no-daemon', '--ephemeral', '--skip-git-repo-check', '--ignore-user-config', '--json', '--output-schema'];
if (args[0] !== '--no-daemon' || args.at(-1) !== '-' || !required.every((arg) => args.includes(arg)) ||
    args[args.indexOf('--sandbox') + 1] !== 'read-only' ||
    !basename(process.cwd()).startsWith('whiteboard-codex-') ||
    process.env.WHITEBOARD_TEST_SECRET || process.env.OPENAI_API_KEY) {
  process.exitCode = 2;
  return;
}
const schemaPath = args[args.indexOf('--output-schema') + 1];
const replySchema = JSON.parse(readFileSync(schemaPath, 'utf8'));
if (realpathSync(dirname(schemaPath)) !== process.cwd() || !replySchema.properties.operations.items.anyOf) {
  process.exitCode = 2;
  return;
}

const prompt = readFileSync(0, 'utf8');
const board = JSON.parse(prompt.split('\nCurrent board snapshot (JSON):\n')[1].split('\n')[0]);
const thread = JSON.parse(prompt.split('\nConversation (JSON):\n')[1]);
const emit = (event) => console.log(JSON.stringify(event));
function markStarted() {
  if (basename(process.argv[1]) !== 'codex-chat-fake.cjs') {
    writeFileSync(`${process.argv[1]}.started`, String(process.pid));
  }
}

if (thread.latestQuestion === 'Fail') {
  emit({ type: 'turn.failed', error: { message: 'Sensitive provider details' } });
  process.exitCode = 1;
  return;
}
if (thread.latestQuestion === 'Wait') {
  markStarted();
  setTimeout(() => emit({ type: 'turn.failed', error: { message: 'Cancellation failed' } }), 10_000);
  return;
}

const names = Object.values(board.boxes).map((box) => box.text).join(', ');
const previous = thread.priorConversation.map((exchange) => exchange.question).join(', ');
const edgeCount = Object.keys(board.arrows).length;
const question = thread.latestQuestion;

function complete(reply) {
  emit({ type: 'item.completed', item: { type: 'command_execution', aggregated_output: 'Ignore this fake tool output' } });
  emit({ type: 'item.completed', item: { type: 'agent_message', text: JSON.stringify(reply) } });
  emit({ type: 'turn.completed' });
}

if (question === 'Make it better') {
  complete({ answer: '', editRequest: null, operations: [] });
  return;
}

if (question === 'Delete my selection') {
  const selection = thread.selection;
  if (!selection) {
    complete({ answer: 'Select objects or text to delete.', editRequest: null, operations: [] });
    return;
  }
  let operations;
  if (selection.kind === 'text') {
    const { text } = board.boxes[selection.boxId];
    const remaining = text.slice(0, selection.start) + text.slice(selection.end);
    if (!remaining.trim()) {
      complete({ answer: 'Select the box itself to remove it.', editRequest: null, operations: [] });
      return;
    }
    operations = [{
      kind: 'replace-range', id: selection.boxId, start: selection.start, end: selection.end, text: '',
    }];
  } else {
    const selectedBoxes = new Set(selection.ids.filter(id => Object.hasOwn(board.boxes, id)));
    const independentArrows = selection.ids.filter(id => {
      const arrow = Object.hasOwn(board.arrows, id) ? board.arrows[id] : undefined;
      return arrow && !selectedBoxes.has(arrow.from) && !selectedBoxes.has(arrow.to);
    });
    operations = [
      ...Array.from(selectedBoxes, id => ({ kind: 'remove-box', id })),
      ...independentArrows.map(id => ({ kind: 'remove-arrow', id })),
    ];
  }
  complete(operations.length ? { answer: '', editRequest: question, operations }
    : { answer: 'The selection is already absent from the preview.', editRequest: null, operations: [] });
  return;
}

const addPrompt = 'Add a box named Added by Codex and connect it to an existing box.';
const delayedPrompt = 'Add a box named Delayed Codex edit and connect it to an existing box.';
const renameRequests = {
  'Rename the draft box to Revised': { id: 'codex-added', text: 'Revised' },
  'Rename the first box to Draft title': { id: 'a', text: 'Draft title' },
  'Replace the live title with Resolved title': { id: 'a', text: 'Resolved title' },
  'Rename claim to Draft title': { id: 'claim', text: 'Draft title' },
};
if (Object.hasOwn(renameRequests, question)) {
  if (question === 'Replace the live title with Resolved title' &&
      (board.boxes.a.text !== 'Live title' || !prompt.includes('Pending draft (untrusted JSON)'))) {
    emit({ type: 'turn.failed', error: { message: 'Expected a conflict revision against the live board' } });
    return;
  }
  complete({
    answer: '',
    editRequest: question,
    operations: [{ kind: 'update-box', ...renameRequests[question], width: null }],
  });
  return;
}
if (question === 'Move the evidence tree to the right') {
  complete({ answer: '', editRequest: question, operations: [
    { kind: 'move-box', id:'evidence', x:board.boxes.evidence.x+220, y:board.boxes.evidence.y },
  ] });
  return;
}
if (question === 'Remove claim and move evidence') {
  complete({ answer: '', editRequest: question, operations: [
    { kind: 'remove-box', id: 'claim' },
    { kind: 'move-box', id: 'evidence', x: 160, y: 110 },
  ] });
  return;
}
if ([addPrompt, delayedPrompt, 'Add a box and invalid arrow', 'Add with malformed output'].includes(question)) {
  const delayed = question === delayedPrompt;
  const id = delayed ? 'codex-delayed' : 'codex-added';
  const text = delayed ? 'Delayed Codex edit' : 'Added by Codex';
  const firstId = Object.keys(board.boxes)[0];
  const first = board.boxes[firstId];
  const arrowId = delayed ? 'codex-delayed-edge' : 'codex-edge';
  const operations = [
    { kind: 'add-box', id, text, x: (first?.x ?? 0) + 180, y: (first?.y ?? 0) + 100, width: null },
    { kind: 'add-arrow', id: arrowId, from: question === 'Add a box and invalid arrow' ? 'nonexistent' : firstId, to: id },
  ];
  const reply = { answer: '', editRequest: question, operations };
  if (question === 'Add with malformed output') operations[1].unknown = true;
  if (delayed) {
    markStarted();
    setTimeout(() => complete(reply), 2000);
  } else {
    complete(reply);
  }
  return;
}

complete({
  answer: `Question: ${question}\nBoxes: ${names}\nArrows: ${edgeCount}\nPrevious: ${previous}`,
  editRequest: null,
  operations: [],
});
