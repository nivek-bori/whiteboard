#!/usr/bin/env node
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');

const args = process.argv.slice(2);
if (args.includes('--help')) {
  console.log('--no-daemon --ephemeral --ignore-user-config --output-schema');
  return;
}
if (args[0] === 'login' && args[1] === 'status') {
  console.log('Logged in to fixture');
  return;
}

const prompt = readFileSync(0, 'utf8');
const snapshot = JSON.parse(prompt.split('\nCurrent board snapshot (JSON):\n')[1].split('\n')[0]);
const { latestQuestion } = JSON.parse(prompt.split('\nConversation (JSON):\n').at(-1));
const root = Object.hasOwn(snapshot.boxes, 'owner');
assert.equal(prompt.includes('Original deep note'), false);
assert.equal(prompt.includes('"subboard"'), false);
if (root) {
  assert.equal(snapshot.boxes.owner.text, 'Research notes');
  assert.equal(prompt.includes('Original inner note'), false);
} else {
  assert.equal(snapshot.boxes.note?.text, 'Original inner note');
  assert.equal(prompt.includes('Research notes'), false);
}
const reply = {
  answer: '',
  editRequest: latestQuestion,
  operations: [{ kind: 'update-box', boardPath: root ? ['owner'] : [], id: 'note', text: 'Revised inner note', width: null }],
};
console.log(JSON.stringify({ type: 'item.completed', item: { type: 'agent_message', text: JSON.stringify(reply) } }));
console.log(JSON.stringify({ type: 'turn.completed' }));
