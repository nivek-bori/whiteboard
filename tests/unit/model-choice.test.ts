import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { createModelPreferences, modelArguments, parseCatalog } from '../../src/main/model-choice';
import { runCodexTurn } from '../../src/main/codex-chat-provider';

const model = {
  slug: 'model-a', display_name: 'Model A', visibility: 'list',
  supported_reasoning_levels: [{ effort: 'low' }, { effort: 'high' }],
  default_reasoning_level: 'high',
};
let dir: string;
beforeEach(() => { dir = mkdtempSync(join(tmpdir(), 'wb-models-')); });
afterEach(() => { rmSync(dir, { force: true, recursive: true }); });
function catalog(models: unknown[]) { writeFileSync(join(dir, 'models_cache.json'), JSON.stringify({ models })); }

it('reads only visible CLI models with their own effort choices', () => {
  const entries = [{ ...model, visibility: 'hide' }, model, model, null, { ...model, slug: '--bad-option' }];
  expect(parseCatalog({ models: entries })).toEqual([
    { id: null, name: 'CLI default', efforts: [], defaultEffort: null },
    { id: 'model-a', name: 'Model A', efforts: ['low', 'high'], defaultEffort: 'high' },
  ]);
});

it('persists a supported pair atomically and falls back if the catalog retires it', () => {
  catalog([model]);
  const models = createModelPreferences(dir, dir);
  const pair = { model: 'model-a', effort: 'high' };
  models.select(pair);
  expect(createModelPreferences(dir, dir).current()).toEqual(pair);
  expect(() => models.select({ ...pair, effort: 'other' })).toThrow();
  expect(models.current()).toEqual(pair);
  catalog([]);
  expect(models.list().selection).toEqual({ model: null, effort: null });
  expect(modelArguments(models.current())).toEqual([]);
});

it('keeps a usable default in fresh and malformed CLI profiles', () => {
  expect(createModelPreferences(dir, dir).list().options).toHaveLength(1);
  writeFileSync(join(dir, 'models_cache.json'), '{');
  writeFileSync(join(dir, 'chat-model.json'), 'null');
  const models = createModelPreferences(dir, dir);
  models.select({ model: null, effort: null });
  expect(models.current()).toEqual({ model: null, effort: null });
});

it('passes the selected model and thinking level to the inference executable', async () => {
  const stub = join(dir, 'model-args');
  writeFileSync(stub, `#!/usr/bin/env node
const args = process.argv.slice(2);
const flag = args.indexOf('--model');
if (flag < 0 || args[flag+1] !== 'model-a' || !args.includes('model_reasoning_effort="high"')) process.exit(2);
console.log(JSON.stringify({type:'item.completed',item:{type:'agent_message',text:JSON.stringify({answer:'yes',editRequest:null,operations:[]})}}));
console.log(JSON.stringify({type:'turn.completed'}));`, { mode: 0o700 });
  expect(await runCodexTurn({ binary: stub, env: { PATH: process.env.PATH }, globalArgs: [] }, 'Test', new AbortController().signal,
    { model: 'model-a', effort: 'high' })).toMatchObject({ kind: 'proposal', proposal: { answer: 'yes' } });
});
