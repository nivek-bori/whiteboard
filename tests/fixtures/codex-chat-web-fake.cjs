#!/usr/bin/env node
const { existsSync, readFileSync } = require('node:fs');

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
const { latestQuestion: question } = JSON.parse(prompt.split('\nConversation (JSON):\n').at(-1));
const source = 'https://example.com/docs';
const encode = (event) => JSON.stringify(event) + '\n';
const emit = (event) => process.stdout.write(encode(event));
function web(phase, id, action, query = '', extra = {}) {
  return { type: `item.${phase}`, item: { type: 'web_search', id: `item_${id}`, query, action, ...extra } };
}
function answer(unterminated = true) {
  const text = JSON.stringify({ answer: `Answer: ${question}`, editRequest: null, operations: [] });
  emit({ type: 'item.completed', item: { type: 'agent_message', text } });
  process.stdout.write(unterminated ? '{"type":"turn.completed"}' : '{"type":"turn.completed"}\n');
}

if (question === 'No web') {
  answer();
} else if (question === 'Final web line') {
  answer(false);
  process.stdout.write(encode(web('completed', 1, { type: 'search', queries: ['Final search'] })).trimEnd());
} else if (question === 'Web limit') {
  emit(web('started', 1, { type: 'other' }));
  for (let id = 2; id <= 102; id++) {
    emit(web('completed', id, { type: 'search', query: 'a'.repeat(520) }));
  }
  emit(web('completed', 1, { type: 'search', query: 'First search' }));
  answer();
} else {
  const start = Buffer.from(encode(web('started', 1, { type: 'search', query: 'Café lookup' })));
  const split = start.indexOf('é') + 1;
  process.stdout.write(start.subarray(0, split));
  setTimeout(() => {
    process.stdout.write(start.subarray(split));
    process.stdout.write('{invalid JSON}\n');
    emit({ type: 'item.completed', item: { type: 'reasoning', id: 'item_90', text: 'Hidden fixture data' } });
    emit(web('updated', 1, { type: 'search', query: 'Unsupported update' }));
    const gate = setInterval(() => {
      if (!existsSync(`${__filename}.release`)) return;
      clearInterval(gate);
      if (question === 'Fail web') {
        emit({ type: 'turn.failed', error: { message: 'Private fixture error' } });
        process.exitCode = 1;
        return;
      }
      emit(web('completed', 1, { type: 'search', query: 'Café lookup' }, '', { results: [{ snippet: 'Hidden fixture result' }] }));
      emit(web('started', 1, { type: 'other' }));
      emit(web('completed', 2, { type: 'open_page', url: 'https://user:pass@example.com/docs?private=1#secret' }));
      emit(web('completed', 3, { type: 'find_in_page', url: source, pattern: 'Hidden fixture pattern' },
        `'Hidden fixture pattern' in ${source}`));
      emit(web('completed', 4, { type: 'open_page', url: 'javascript:void(0)' }));
      answer();
    }, 25);
  }, 40);
}
