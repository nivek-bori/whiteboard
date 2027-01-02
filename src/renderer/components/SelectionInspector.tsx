import { hasOwn, type Board } from '../../shared/board';
import { colors, defaultColor, fonts, selectableFont, selectableFonts, type BoardColor, type BoardStyle, type SelectableFont } from '../../shared/board-style';
import { fontGlyphs } from '../assets/selection-inspector-font-glyphs';
import './selection-inspector.css';

type InspectorProps = {
  board: Board;
  selection: readonly string[];
  creation?: { tool: 'text' | 'arrow'; style: BoardStyle };
  onStyle(style: BoardStyle, pointer: boolean): void;
};

function shared<T>(values: T[]): T | undefined {
  return values.every((value) => value === values[0]) ? values[0] : undefined;
}

export function SelectionInspector({ board, selection, creation, onStyle }: InspectorProps) {
  const selectedColors: BoardColor[] = [];
  const selectedFonts: SelectableFont[] = [];
  if (creation) {
    selectedColors.push(creation.style.color ?? defaultColor);
    if (creation.tool === 'text') selectedFonts.push(selectableFont(creation.style.font));
  }
  for (const id of selection) {
    if (hasOwn(board.boxes, id)) {
      const box = board.boxes[id];
      if (box.image) continue;
      selectedColors.push(box.color ?? defaultColor);
      selectedFonts.push(selectableFont(box.font));
    } else if (hasOwn(board.arrows, id)) {
      selectedColors.push(board.arrows[id].color ?? defaultColor);
    }
  }
  if (!selectedColors.length) return null;

  const color = shared(selectedColors);
  const font = shared(selectedFonts);
  return (
    <aside className="wb-selection-inspector" aria-label="Selection style" data-selection-inspector
      onMouseDown={event => {
        // Keep the text editor’s caret and range while using the pointer.
        if (creation && event.button === 0) event.preventDefault();
      }}>
      <div className="wb-style-options" role="group" aria-label={color === undefined ? 'Color, mixed' : 'Color'}>
        {(Object.keys(colors) as BoardColor[]).map((value) => (
          <button type="button" key={value} className="wb-style-option" data-board-color={value}
            aria-label={colors[value]} title={`Color — ${colors[value]}`} aria-pressed={color === value}
            onClick={(event) => onStyle({ color: value }, event.detail > 0)}>
            <svg className="wb-style-swatch" aria-hidden="true" viewBox="0 0 30 30">
              <circle cx="15" cy="15" r="13" />
            </svg>
          </button>
        ))}
      </div>
      {selectedFonts.length > 0 && (
        <div className="wb-style-options wb-font-options" role="group" aria-label={font === undefined ? 'Font, mixed' : 'Font'}>
          {selectableFonts.map((value) => (
            <button type="button" key={value} className="wb-style-option" data-board-font={value}
              aria-label={fonts[value]} title={`Font — ${fonts[value]}`} aria-pressed={font === value}
              onClick={(event) => onStyle({ font: value }, event.detail > 0)}>
              <svg className="wb-style-font-glyph" aria-hidden="true" viewBox="0 0 30 30">
                {value === 'times' || value === 'serif'
                  ? <text x="15" y="23.5" textAnchor="middle" fontSize="24.5" fontFamily="var(--wb-object-font)">Aa</text>
                  : <path d={fontGlyphs[value]} />}
              </svg>
            </button>
          ))}
        </div>
      )}
    </aside>
  );
}
