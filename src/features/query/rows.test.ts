import { describe, expect, it } from 'vitest';
import { groupRows } from './rows';

describe('groupRows', () => {
  it('groups rows in order of first appearance', () => {
    const groups = groupRows([
      { group: 'Site', label: 'Location', value: '3, 4' },
      { group: 'Building', label: 'Built', value: 'Jan 2000' },
      { group: 'Site', label: 'Elevation', value: '30 m' },
      { group: 'Power', label: 'Supply', value: 'Energised' },
      { group: 'Building', label: 'Status', value: 'operating' },
    ]);
    expect(groups.map((g) => g.group)).toEqual(['Site', 'Building', 'Power']);
    expect(groups[0]!.rows).toEqual([
      { label: 'Location', value: '3, 4' },
      { label: 'Elevation', value: '30 m' },
    ]);
    expect(groups[1]!.rows.map((r) => r.label)).toEqual(['Built', 'Status']);
  });

  it('returns nothing for no rows', () => {
    expect(groupRows([])).toEqual([]);
  });
});
