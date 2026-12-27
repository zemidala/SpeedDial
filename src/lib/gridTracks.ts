const MIN_TILE_WIDTH = 120;

export function gridTracks(width: number, maxColumns: number, gap: number, scrollbar = 0): {columns: string; height: number} {
  const fitting = Math.floor((width + scrollbar + gap) / (MIN_TILE_WIDTH + gap));
  const count = Math.max(1, Math.min(maxColumns, fitting));
  const free = width - (count - 1) * gap;
  const tile = Math.floor(free / count / 2) * 2;
  const wider = Math.floor((free - tile * count) / 2);
  const columns = Array.from({length: count}, (_, i) => `${i < wider ? tile + 2 : tile}px`).join(' ');
  const steady = Math.floor((free + scrollbar) / count / 2) * 2;
  return {columns, height: Math.round(steady * 3 / 16) * 4};
}
