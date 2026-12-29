import { readFileSync } from 'node:fs';
import { parseBoardFile } from '../src/shared/board';
import { decodeImages } from '../src/main/image-store';

async function validate(path: string) {
  try {
    const bytes = readFileSync(path);
    let text: string;
    try {
      text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes);
    } catch {
      throw new Error('invalid UTF-8; save the file as UTF-8 JSON');
    }
    const { board, images } = parseBoardFile(text);
    await decodeImages(images);
    console.log(`Valid board (v${board.schemaVersion}): ${path}`);
  } catch (error) {
    console.error(`${path}: ${error instanceof Error ? error.message : String(error)}`);
    process.exitCode = 1;
  }
}

const args = process.argv.slice(2);
if (args.length !== 1) {
  console.error('Usage: npm run board:validate -- <path>');
  process.exitCode = 1;
} else {
  void validate(args[0]);
}
