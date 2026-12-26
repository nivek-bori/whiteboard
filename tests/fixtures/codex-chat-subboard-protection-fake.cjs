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
assert.deepEqual(snapshot.arrows.edge, {
  from: 'source', to: 'target', aiProtected: true,
});
const reply = {
  answer: '',
  editRequest: latestQuestion,
  operations: [
    // This box clears the protected route at 100%, but enters its wider clearance at 20%.
    { kind: 'add-box', boardPath: [], id: 'obstacle', x: 60, y: 24, width: 60, text: 'Box' },
  ],
};
console.log(JSON.stringify({ type: 'item.completed', item: { type: 'agent_message', text: JSON.stringify(reply) } }));
console.log(JSON.stringify({ type: 'turn.completed' }));
