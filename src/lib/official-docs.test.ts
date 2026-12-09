import { describe, expect, it } from 'vitest';
import { errorCodesInTables } from './official-docs';

describe('errorCodesInTables', () => {
  const mdx = [
    'Text that mentions `OUTSIDE_TABLE` is not a row.',
    '',
    '| Code | When it happens | Class |',
    '| --- | --- | --- |',
    '| `ALPHA_FAILED` | Mentions `IN_SECOND_CELL` | test |',
    '  | `BETA_2_FAILED` | Something | configuration |  ',
    '',
    '| Field | Description |',
    '| --- | --- |',
    '| `NOT_A_CODE_TABLE` | A table under another header |',
    '| `code` | Lowercase |',
    '',
    '|  Code  | Usual cause |',
    '| --- | --- |',
    '| `GAMMA_FAILED`, `ALPHA_FAILED` | Both codes in one cell |',
  ].join('\n');

  it('lists the first-cell codes of every Code table once, in order of appearance', () => {
    expect(errorCodesInTables(mdx)).toEqual([
      'ALPHA_FAILED',
      'BETA_2_FAILED',
      'GAMMA_FAILED',
    ]);
  });

  it('ignores a table whose first header is not Code, even right after a Code table', () => {
    const afterCodeTable = [
      '| Code | When it happens |',
      '| --- | --- |',
      '| `ALPHA_FAILED` | Something |',
      'A paragraph that ends with a pipe `PROSE_CODE` |',
      '| Variable | Meaning |',
      '| --- | --- |',
      '| `E2E_VARIABLE` | Not an error code |',
    ].join('\n');

    expect(errorCodesInTables(afterCodeTable)).toEqual(['ALPHA_FAILED']);
  });

  it('returns no codes when there is no Code table', () => {
    expect(errorCodesInTables('| Class | Exit code |\n| --- | --- |')).toEqual(
      [],
    );
  });
});
