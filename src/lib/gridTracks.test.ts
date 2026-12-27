import {describe, expect, it} from 'vitest';
import {gridTracks} from './gridTracks';

describe('gridTracks', () => {
  it('tiles are whole even pixels at every width and fill the row', () => {
    for (let width = 100; width <= 2600; width++) {
      for (const max of [1, 3, 6, 7, 12]) {
        const {columns, height} = gridTracks(width, max, 16);
        const tiles = columns.split(' ').map((track) => Number(track.slice(0, -2)));
        expect(tiles.length).toBeLessThanOrEqual(max);
        expect(tiles.every((tile) => tile % 2 === 0)).toBe(true);
        expect(height % 4).toBe(0);
        const used = tiles.reduce((sum, tile) => sum + tile, 0) + (tiles.length - 1) * 16;
        expect(width - used).toBeGreaterThanOrEqual(0);
        expect(width - used).toBeLessThan(2);
      }
    }
  });

  it('a scrollbar that appears changes neither the tile height nor the number of columns', () => {
    for (let width = 300; width <= 2600; width++) {
      const [without, withBar] = [gridTracks(width, 6, 20), gridTracks(width - 11, 6, 20, 11)];
      expect(withBar.height).toBe(without.height);
      expect(withBar.columns.split(' ')).toHaveLength(without.columns.split(' ').length);
    }
  });

  it('tiles are no narrower than 120px while more than one fits', () => {
    expect(gridTracks(400, 6, 16).columns).toBe('124px 122px 122px');
    expect(gridTracks(1296, 6, 16).columns).toBe('204px 204px 202px 202px 202px 202px');
  });
});
