import { readFileSync } from 'node:fs';
import { parseBoard } from '../src/shared/board';

const args = process.argv.slice(2);
if (args.length !== 1) {
  console.error('Usage: npm run board:validate -- <path>');
  process.exitCode = 1;
} else {
  const [path] = args;
  try {
    const bytes = readFileSync(path);
    let text: string;
    try {
      text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes);
    } catch {
      throw new Error('invalid UTF-8; save the file as UTF-8 JSON');
    }
    parseBoard(text);
    console.log(`Valid board: ${path}`);
  } catch (error) {
    console.error(`${path}: ${error instanceof Error ? error.message : String(error)}`);
    process.exitCode = 1;
  }
}
