#!/usr/bin/env node
const { readFileSync, writeFileSync } = require('node:fs');
const { basename } = require('node:path');

const args = process.argv.slice(2);
if (args[0] === 'exec' && args[1] === '--help') {
  console.log('--ephemeral --ignore-user-config');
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

const required = ['--no-daemon', '--ephemeral', '--skip-git-repo-check', '--ignore-user-config', '--json'];
if (args[0] !== '--no-daemon' || args.at(-1) !== '-' || !required.every((arg) => args.includes(arg)) ||
    args[args.indexOf('--sandbox') + 1] !== 'read-only' ||
    !basename(process.cwd()).startsWith('whiteboard-codex-') ||
    process.env.WHITEBOARD_TEST_SECRET || process.env.OPENAI_API_KEY) {
  process.exitCode = 2;
  return;
}

const prompt = readFileSync(0, 'utf8');
const board = JSON.parse(prompt.split('\nCurrent board snapshot (JSON):\n')[1].split('\n')[0]);
const thread = JSON.parse(prompt.split('\nConversation (JSON):\n')[1]);
const emit = (event) => console.log(JSON.stringify(event));

if (thread.latestQuestion === 'Fail') {
  emit({ type: 'turn.failed', error: { message: 'Sensitive provider details' } });
  process.exitCode = 1;
  return;
}
if (thread.latestQuestion === 'Wait') {
  writeFileSync(`${process.argv[1]}.started`, String(process.pid));
  setTimeout(() => emit({ type: 'turn.failed', error: { message: 'Cancellation failed' } }), 10_000);
  return;
}

const names = Object.values(board.boxes).map((box) => box.text).join(', ');
const previous = thread.priorConversation.map((exchange) => exchange.question).join(', ');
const edgeCount = Object.keys(board.arrows).length;
emit({ type: 'item.completed', item: { type: 'command_execution', aggregated_output: 'Ignore this fake tool output' } });
emit({ type: 'item.completed', item: {
  type: 'agent_message', text: `Question: ${thread.latestQuestion}\nBoxes: ${names}\nArrows: ${edgeCount}\nPrevious: ${previous}`,
} });
emit({ type: 'turn.completed' });
