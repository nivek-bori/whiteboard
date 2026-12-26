import { clipboard, ClipboardItem, ipcMain, type IpcMainInvokeEvent } from 'electron';
import { validateBoard } from '../shared/board';
import {
  boardClipboardChannels, encodeFragment, isClipboardSizeAllowed, readClipboardText, type BoardClipboardRead,
} from '../shared/board-clipboard';

const fragmentType = 'electron application/osclipboard;format="local.whiteboard.fragment"';
const textType = 'text/plain';

interface BoardClipboardOptions {
  trusted(event: IpcMainInvokeEvent): boolean;
}

export function initBoardClipboard({ trusted }: BoardClipboardOptions) {
  ipcMain.handle(boardClipboardChannels.read, async (event): Promise<BoardClipboardRead> => {
    if (!trusted(event)) throw new Error('Whiteboard renderer unavailable.');
    try {
      const items = await clipboard.read();
      const custom = items.find((item) => item.types.includes(fragmentType));
      const item = custom ?? items.find((item) => item.types.includes(textType));
      if (item) {
        const data = await item.getType(custom ? fragmentType : textType);
        if (isClipboardSizeAllowed(data.size)) {
          const text = new TextDecoder('utf-8', { fatal: true }).decode(await data.arrayBuffer());
          return readClipboardText(text, !!custom);
        }
      }
    } catch { /* Clipboard content may be unavailable or malformed. */ }
    return { kind: 'empty' };
  });

  ipcMain.handle(boardClipboardChannels.write, async (event, fragment: unknown, text: unknown): Promise<boolean> => {
    if (!trusted(event)) throw new Error('Whiteboard renderer unavailable.');
    try {
      if (typeof text !== 'string') return false;
      const items: Record<string, string> = {};
      if (fragment !== null) {
        validateBoard(fragment);
        if (!Object.keys(fragment.boxes).length) return false;
        const payload = encodeFragment(fragment);
        if (!isClipboardSizeAllowed(Buffer.byteLength(payload)) ||
          (text !== '' && !isClipboardSizeAllowed(Buffer.byteLength(text)))) return false;
        items[fragmentType] = payload;
        if (text !== '') items[textType] = text;
      } else {
        if (!text.trim() || !isClipboardSizeAllowed(Buffer.byteLength(text))) return false;
        items[textType] = text;
      }
      await clipboard.write([new ClipboardItem(items)]);
      return true;
    } catch {
      return false;
    }
  });
}
