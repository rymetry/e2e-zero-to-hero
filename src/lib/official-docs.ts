const ERROR_CODE = /`([A-Z][A-Z0-9_]*)`/g;

export function errorCodesInTables(mdx: string): string[] {
  const codes = new Set<string>();
  let table: 'code' | 'other' | undefined;
  for (const line of mdx.split('\n')) {
    const row = line.trim();
    if (!row.startsWith('|')) {
      table = undefined;
      continue;
    }
    const firstCell = row.split('|')[1].trim();
    if (table === undefined) {
      table = firstCell === 'Code' ? 'code' : 'other';
      continue;
    }
    if (table === 'other') continue;
    for (const match of firstCell.matchAll(ERROR_CODE)) codes.add(match[1]);
  }
  return [...codes];
}
