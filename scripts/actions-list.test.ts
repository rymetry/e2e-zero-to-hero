import { describe, expect, it } from 'vitest';
import {
  fetchCompleteActionsList,
  InvalidActionsListError,
} from './actions-list.mjs';

describe('fetchCompleteActionsList', () => {
  it.each(['workflow_runs', 'jobs', 'check_runs'] as const)(
    'requires total_count on every %s page even when all IDs are present',
    (key) => {
      const first = Array.from({ length: 100 }, (_, i) => ({ id: i + 1 }));
      const last = [{ id: 101 }];
      const fetchList = (missingPage?: number) =>
        fetchCompleteActionsList(
          (page) => ({
            ...(page === missingPage ? {} : { total_count: 101 }),
            [key]: page === 1 ? first : last,
          }),
          key,
          key,
        );

      expect(fetchList()).toEqual([...first, ...last]);
      expect(() => fetchList(1)).toThrow(InvalidActionsListError);
      expect(() => fetchList(2)).toThrow(InvalidActionsListError);
    },
  );
});
