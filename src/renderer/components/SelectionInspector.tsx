import { hasOwn, type Board } from '../../shared/board';
import { colors, defaultColor, defaultFont, fonts, type BoardColor, type BoardFont, type BoardStyle } from '../../shared/board-style';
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
      <div role="group" aria-label={color === undefined ? 'Color, mixed' : 'Color'}>
        <div className="wb-style-heading">Color{color === undefined && <span>Mixed</span>}</div>
        <div className="wb-style-colors">
          {(Object.keys(colors) as BoardColor[]).map((value) => (
            <button type="button" key={value} data-board-color={value}
              aria-label={colors[value]} title={colors[value]} aria-pressed={color === value}
              onClick={(event) => onStyle({ color: value }, event.detail > 0)}>
              <span className="wb-style-swatch" />
            </button>
          ))}
        </div>
      </div>
      {selectedFonts.length > 0 && (
        <div role="group" aria-label={font === undefined ? 'Font, mixed' : 'Font'}>
          <div className="wb-style-heading">Font{font === undefined && <span>Mixed</span>}</div>
          <div className="wb-style-fonts">
            {(Object.keys(fonts) as BoardFont[]).map((value) => (
              <button type="button" key={value} data-board-font={value} aria-pressed={font === value}
                onClick={(event) => onStyle({ font: value }, event.detail > 0)}>
                {fonts[value]}
              </button>
            ))}
          </div>
        </div>
      )}
    </aside>
  );
}
