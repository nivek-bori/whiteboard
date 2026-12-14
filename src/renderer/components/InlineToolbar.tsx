import { marks, type Mark } from '../../shared/inline-format';
const titles = { bold: 'Bold', italic: 'Italic', underline: 'Underline' };

export function InlineToolbar({ onMark, pressed }: { onMark(mark: Mark): void; pressed: Partial<Record<Mark, boolean>> }) {
  return <div className="wb-inline-toolbar" data-inline-toolbar data-canvas-editor role="group" aria-label="Text formatting">
    {marks.map((mark, i) => <button key={mark} type="button" title={titles[mark]} aria-label={titles[mark]}
      aria-pressed={Boolean(pressed[mark])} className={`wb-mark-${mark}`}
      onMouseDown={event => event.preventDefault()} onClick={() => onMark(mark)}>{['B', 'I', 'U'][i]}</button>)}
  </div>;
}
