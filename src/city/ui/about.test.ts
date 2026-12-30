import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { CREDITS } from './about';

describe('CREDITS', () => {
  it('has a credit for every row of the data table in the README', () => {
    const readme = readFileSync('README.md', 'utf8');
    const table = readme.slice(readme.indexOf('## Data credits')).match(/^\|.*\|$/gm) ?? [];
    expect(CREDITS).toHaveLength(table.length - 2);
  });
  it('links to the OpenStreetMap license, as its terms ask', () => {
    expect(JSON.stringify(CREDITS)).toContain('https://www.openstreetmap.org/copyright');
  });
});
