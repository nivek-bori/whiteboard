import { hasOwn, type Board } from '../../shared/board';
import { colors, defaultColor, defaultFont, fonts, type BoardColor, type BoardFont, type BoardStyle } from '../../shared/board-style';
import { fontGlyphs } from '../assets/selection-inspector-font-glyphs';
import './selection-inspector.css';

type InspectorProps = {
  board: Board;
  selection: readonly string[];
  onStyle(style: BoardStyle, pointer: boolean): void;
};

function shared<T>(values: T[]): T | undefined {
  return values.every((value) => value === values[0]) ? values[0] : undefined;
}

export function SelectionInspector({ board, selection, onStyle }: InspectorProps) {
  const selectedColors: BoardColor[] = [];
  const selectedFonts: BoardFont[] = [];
  for (const id of selection) {
    if (hasOwn(board.boxes, id)) {
      const box = board.boxes[id];
      selectedColors.push(box.color ?? defaultColor);
      selectedFonts.push(box.font ?? defaultFont);
    } else if (hasOwn(board.arrows, id)) {
      selectedColors.push(board.arrows[id].color ?? defaultColor);
    }
  }
  if (!selectedColors.length) return null;

  const color = shared(selectedColors);
  const font = shared(selectedFonts);
  return (
    <aside className="wb-selection-inspector" aria-label="Selection style" data-selection-inspector>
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
        <div className="wb-style-options" role="group" aria-label={font === undefined ? 'Font, mixed' : 'Font'}>
          {(Object.keys(fonts) as BoardFont[]).map((value) => (
            <button type="button" key={value} className="wb-style-option" data-board-font={value}
              aria-label={fonts[value]} title={`Font — ${fonts[value]}`} aria-pressed={font === value}
              onClick={(event) => onStyle({ font: value }, event.detail > 0)}>
              <svg className="wb-style-font-glyph" aria-hidden="true" viewBox="0 0 30 30">
                <path d={fontGlyphs[value]} />
              </svg>
            </button>
          ))}
        </div>
      )}
    </aside>
  );
}
