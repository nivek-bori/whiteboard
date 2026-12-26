#!/usr/bin/env node
const { readFileSync, realpathSync, statSync, writeFileSync } = require('node:fs');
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
const configs = args.flatMap((arg, index) => arg === '-c' ? [args[index + 1]] : []);
if (args[0] !== '--no-daemon' || args.at(-1) !== '-' || !required.every((arg) => args.includes(arg)) ||
    !configs.includes('web_search="live"') ||
    configs.some(config => /^features\.web_search(?:_cached|_request)?=false$/.test(config)) ||
    !configs.includes('features.shell_tool=false') || !configs.includes('features.unified_exec=false') ||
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

const pictures = args.flatMap((arg, index) => arg === '-i' ? [args[index + 1]] : []);
function jpegSize(bytes) {
  let at = 2;
  while (at + 9 < bytes.length && bytes[at] === 0xFF) {
    const marker = bytes[at + 1];
    if (marker >= 0xC0 && marker <= 0xCF && ![0xC4, 0xC8, 0xCC].includes(marker)) {
      return `${bytes.readUInt16BE(at + 7)}x${bytes.readUInt16BE(at + 5)}`;
    }
    at += 2 + bytes.readUInt16BE(at + 2);
  }
  return 'unknown';
}
function describePicture(file) {
  const private_ = (statSync(file).mode & 0o777) === 0o600 && realpathSync(dirname(file)) === process.cwd();
  return `${basename(file)}:${jpegSize(readFileSync(file))}${private_ ? '' : ':exposed'}`;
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
  emit({ type: 'item.completed', item: { type: 'web_search', query: 'synthetic source', action: { type: 'search', query: 'synthetic source' } } });
  emit({ type: 'item.completed', item: { type: 'command_execution', aggregated_output: 'Ignore this fake tool output' } });
  emit({ type: 'item.completed', item: { type: 'agent_message', text: JSON.stringify(reply) } });
  emit({ type: 'turn.completed' });
}

if (question === 'Which pictures?') {
  const list = prompt.split('\n').filter(line => line.startsWith('Attached pictures') || line.startsWith('Allowed images')).join(' | ');
  complete({ answer: `Pictures: ${pictures.map(describePicture).join(', ') || 'none'}\nList: ${list || 'none'}`, editRequest: null, operations: [] });
  return;
}

if (question === 'Make it better') {
  complete({ answer: '', editRequest: null, operations: [] });
  return;
}

if (question === 'Remove box a') {
  complete({ answer: '', editRequest: question, operations: [{ kind: 'remove-box', id: 'a' }] });
  return;
}

const evaporationQuestion = 'Why does evaporation happen?';
const chatOnly = ' Answer in Chat only.';
const authored = thread.latestAuthoredText?.trim();
if (authored === evaporationQuestion || authored === evaporationQuestion + chatOnly) {
  const answer = 'Some surface molecules have enough kinetic energy to escape into the air as water vapor.';
  if (!prompt.includes('including when answering a question') ||
      !prompt.includes('no board changes or a Chat-only answer, return no operations for this turn') ||
      !prompt.includes('For editRequest, quote only latestAuthoredText.') ||
      !prompt.includes('Referenced objects (JSON):\n[{"id":"a","label":"Water cycle"}]')) {
    emit({ type: 'turn.failed', error: { message: 'Expected board-first policy and authored question with board focus' } });
    return;
  }
  if (authored.endsWith(chatOnly)) {
    complete({ answer, editRequest: null, operations: [] });
    return;
  }
  complete({ answer, editRequest: evaporationQuestion, operations: [
    { kind: 'add-box', id: 'codex-evaporation', text: `Evaporation\n${answer}`, x: 180, y: 100, width: null },
    { kind: 'add-arrow', id: 'codex-evaporation-edge', from: 'a', to: 'codex-evaporation' },
  ] });
  return;
}

const addPrompt = 'Add a box named Added by Codex and connect it to an existing box.';
const referenceOnlyLead = 'Pay special attention to the referenced objects.';
const referenceOnlyLabel = `${referenceOnlyLead}\n[Object reference ${JSON.stringify({ id: 'a', label: addPrompt })}]`;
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
if (question === 'Add a three-label tree') {
  complete({ answer: '', editRequest: question, operations: [
    { kind: 'add-box', id: 'codex-root', text: 'AI root', x: 300, y: 100, width: null },
    { kind: 'add-box', id: 'codex-branch', text: 'AI branch', x: 300, y: 200, width: null },
    { kind: 'add-box', id: 'codex-leaf', text: 'AI leaf', x: 300, y: 300, width: null },
    { kind: 'add-arrow', id: 'codex-root-edge', from: 'codex-root', to: 'codex-branch' },
    { kind: 'add-arrow', id: 'codex-leaf-edge', from: 'codex-branch', to: 'codex-leaf' },
    { kind: 'group-tree', id: 'codex-tree', members: ['codex-root', 'codex-branch', 'codex-leaf'] },
  ] });
  return;
}
if (question === 'Expand the research tree with an experimental plan') {
  const titles = {
    experimental_plan: 'Experimental Plan',
    sampling_method: 'Sampling Method',
    primary_population: 'Primary Population',
    control_group: 'Control Group',
    outcomes: 'Outcomes',
    expected_findings: 'Expected Findings',
    limitations: 'Limitations',
    protocol_review: 'Protocol Review',
    data_collection: 'Data Collection',
    follow_up: 'Follow Up',
    validation_checks: 'Validation Checks',
    reporting: 'Reporting',
  };
  const ids = Object.keys(titles);
  complete({ answer: '', editRequest: question, operations: [
    ...ids.map((id, index) => ({ kind: 'add-box', id, text: titles[id], x: 340 + 36 * index, y: 320, width: null })),
    ...ids.map((id, index) => ({ kind: 'add-arrow', id: `link_${id}`, from: index ? ids[Math.floor((index - 1) / 2)] : 'evidence', to: id })),
    { kind: 'group-tree', id: 'expanded_research', members: ['evidence', ...ids] },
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
if ([addPrompt, referenceOnlyLabel, delayedPrompt, 'Add a box and invalid arrow', 'Add with malformed output'].includes(question)) {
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
  const reply = { answer: '', editRequest: question === referenceOnlyLabel ? referenceOnlyLead : question, operations };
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
