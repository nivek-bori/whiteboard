import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { getSystemErrorMessage } from 'node:util';

function macFiles() {
  const localRequire = process.getBuiltinModule('node:module').createRequire(join(__dirname, 'board-file.cjs'));
  const native = join(process.resourcesPath ?? __dirname, 'darwin_' + process.arch, 'koffi.node');
  const ffi: typeof import('koffi') = localRequire(existsSync(native) ? native : 'koffi');
  const libc = ffi.load(null);
  const rename = libc.func('int renamex_np(const char *from, const char *to, unsigned int flags)');
  const get = libc.func('long getxattr(const char *path, const char *name, _Out_ void *value, size_t size, unsigned int position, int options)');
  const set = libc.func('int setxattr(const char *path, const char *name, const void *value, size_t size, unsigned int position, int options)');
  const attribute = 'local.whiteboard.outside-deletions';
  return {
    exchange(from: string, to: string) {
      const swap = 2;
      if (rename(from, to, swap) !== 0) throw new Error(getSystemErrorMessage(-ffi.errno()));
    },
    outsideDeletions(path: string): Set<string> {
      const size = get(path, attribute, null, 0, 0, 1);
      if (size <= 0 || size > 1024 * 1024) return new Set();
      const bytes = Buffer.alloc(size);
      if (get(path, attribute, bytes, size, 0, 1) !== size) return new Set();
      return new Set(bytes.toString().split('\n'));
    },
    storeDeletions(path: string, ids: ReadonlySet<string>) {
      const bytes = Buffer.from([...ids].join('\n'));
      if (set(path, attribute, bytes, bytes.length, 0, 1) !== 0) throw new Error(getSystemErrorMessage(-ffi.errno()));
    },
  };
}

let bindings: ReturnType<typeof macFiles> | undefined;

export const macFile = process.platform === 'darwin' ? {
  exchange(from: string, to: string) { (bindings ??= macFiles()).exchange(from, to); },
  outsideDeletions(path: string) { return (bindings ??= macFiles()).outsideDeletions(path); },
  storeDeletions(path: string, ids: ReadonlySet<string>) { (bindings ??= macFiles()).storeDeletions(path, ids); },
} : undefined;
