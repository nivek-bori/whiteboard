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
const { latestQuestion, priorConversation } = JSON.parse(prompt.split('\nConversation (JSON):\n').at(-1));
const scope = latestQuestion.includes('child') ? 'child' : 'root';
assert.equal(snapshot.boxes.note.text, `${scope} private note`);
assert.equal(priorConversation.length, 0);
assert.equal(JSON.stringify(snapshot).includes('subboard'), false);
assert.equal(prompt.includes(scope === 'root' ? 'child private note' : 'root private note'), false);
assert.equal(prompt.includes('grandchild private note'), false);
const reply = {
  answer: '',
  editRequest: latestQuestion,
  operations: [{ kind: 'update-box', boardPath: [], id: 'note', text: `${scope} revised note`, width: null }],
};
console.log(JSON.stringify({ type: 'item.completed', item: { type: 'agent_message', text: JSON.stringify(reply) } }));
console.log(JSON.stringify({ type: 'turn.completed' }));
