import { readFileSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { isAbsolute, join } from 'node:path';
import { cliChoice, type ModelCatalog, type ModelChoice, type ModelOption } from '../shared/model-choice';
import { writePreference } from './write-preference';

const preferenceFile = 'chat-model.json';
const cliOption: ModelOption = { id: null, name: 'CLI default', efforts: [], defaultEffort: null };

function readJson(path: string, maxBytes: number): unknown {
  try {
    if (statSync(path).size <= maxBytes) return JSON.parse(readFileSync(path, 'utf8'));
  } catch { /* A fresh profile can use the CLI defaults. */ }
  return null;
}

function record(value: unknown): Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value) ? value as Record<string, unknown> : {};
}

export function parseCatalog(value: unknown): ModelOption[] {
  const options = [cliOption];
  const models = record(value).models;
  if (!Array.isArray(models)) return options;
  const seen = new Set<string>();
  for (const entry of models) {
    const { slug, display_name, visibility, supported_reasoning_levels, default_reasoning_level } = record(entry);
    if (visibility !== 'list' || typeof slug !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9._:/-]{0,159}$/.test(slug) || seen.has(slug)) continue;
    seen.add(slug);
    const levels: unknown[] = Array.isArray(supported_reasoning_levels) ? supported_reasoning_levels : [];
    const efforts = [...new Set(levels.map(level => record(level).effort)
      .filter((level): level is string => typeof level === 'string' && /^[a-z][a-z0-9_-]{0,31}$/.test(level)))];
    options.push({
      id: slug,
      name: typeof display_name === 'string' && display_name.trim() ? display_name.slice(0, 160) : slug,
      efforts,
      defaultEffort: typeof default_reasoning_level === 'string' && efforts.includes(default_reasoning_level)
        ? default_reasoning_level : null,
    });
  }
  return options;
}

function supported(choice: unknown, options: ModelOption[]): choice is ModelChoice {
  const { model, effort } = record(choice);
  const selected = options.find(option => option.id === model);
  return !!selected && (effort === null || typeof effort === 'string' && selected.efforts.includes(effort));
}

export function createModelPreferences(userData: string, catalogDirectory = (
  process.env.CODEX_HOME && isAbsolute(process.env.CODEX_HOME) ? process.env.CODEX_HOME : join(homedir(), '.codex')
)) {
  const catalogPath = join(catalogDirectory, 'models_cache.json');
  let selection: unknown = readJson(join(userData, preferenceFile), 8192);
  let options: ModelOption[];
  function refresh(): ModelCatalog {
    options = parseCatalog(readJson(catalogPath, 16 * 1024 * 1024));
    return { options, selection: supported(selection, options) ? selection : cliChoice };
  }
  refresh();
  return {
    list: refresh,
    current(): ModelChoice { return supported(selection, options) ? selection : cliChoice; },
    select(value: unknown) {
      refresh();
      if (!supported(value, options)) throw new Error('That model or thinking level is no longer available. Reopen the picker.');
      const next = { model: value.model, effort: value.effort };
      writePreference(userData, preferenceFile, next);
      selection = next;
    },
  };
}

export function modelArguments(choice?: ModelChoice): string[] {
  if (!choice?.model) return [];
  return ['--model', choice.model, ...(choice.effort ? ['-c', 'model_reasoning_effort=' + JSON.stringify(choice.effort)] : [])];
}
