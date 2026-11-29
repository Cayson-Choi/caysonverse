/**
 * Which place names the map shows at each zoom step (owner 2026-11-29: "제일 작게 보일 때는 중요한 건물 일부만 이름표가 보이고 확대할수록
 * 이름표가 더 보이는 걸로"). One table, easy to change:
 *  - `minStep`: the zoom step (game/overviewZoom.ts: 0 = the whole map, each + press one more) from which the name shows;
 *  - `priority`: where two names would sit on each other, the lower number keeps its place (the other moves aside or waits);
 *  - `important`: one of the names the whole map shows.
 * A place not in the table (a new one) shows from DEFAULT_MIN_STEP with the lowest priority.
 */
export interface MapLabelLod {
  id: string;
  name: string;
  minStep: number;
  priority: number;
  important: boolean;
}

const important = (id: string, name: string, priority: number): MapLabelLod => ({ id, name, minStep: 0, priority, important: true });
const minor = (id: string, name: string, minStep: number, priority: number): MapLabelLod => ({ id, name, minStep, priority, important: false });

export const MAP_LABEL_LOD: readonly MapLabelLod[] = Object.freeze([
  important("plaza", "광장", 1),
  important("memorial", "추모관", 2),
  important("lot_gate", "케이슨랜드", 3),
  important("busstop", "버스정류장", 4),
  important("lake", "케이슨 낚시터", 5),
  important("cafe", "카페", 6),
  important("lot_school", "학교", 7),
  important("lot_library", "도서관", 8),
  important("lot_chapel", "성당", 9),
  important("lot_church", "교회", 10),
  important("lot_temple", "절", 11),
  minor("waterfall", "폭포", 1, 20),
  ...Array.from({ length: 10 }, (_, k) => minor(`house_${k + 1}`, `${k + 1}번 집`, 1, 30 + k)),
]);

/** A place missing from the table: shown one step in, after every place in it. */
export const DEFAULT_MIN_STEP = 1;
const DEFAULT_PRIORITY = 100;

const byId = new Map(MAP_LABEL_LOD.map((l) => [l.id, l]));

/** The table's row for a place (a stand-in for a place not in it). */
export function labelLod(id: string): MapLabelLod {
  return byId.get(id) ?? { id, name: id, minStep: DEFAULT_MIN_STEP, priority: DEFAULT_PRIORITY, important: false };
}

/** Is a place's name on the map at this zoom level (a fractional step: the wheel and a pinch stop between steps)? */
export function labelShown(id: string, level: number, eps = 0.02): boolean {
  return level + eps >= labelLod(id).minStep;
}

/** Place ids in the order their names take their room on the map: by priority, then as given. */
export function byLabelPriority<T extends { id: string }>(places: readonly T[]): T[] {
  return places
    .map((p, i) => ({ p, i, k: labelLod(p.id).priority }))
    .sort((a, b) => a.k - b.k || a.i - b.i)
    .map((x) => x.p);
}
