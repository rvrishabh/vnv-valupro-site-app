import { siteVisitSchema } from '../src/schemas/site-visit.schema';
import { todayIsoDate } from '../src/utils/date.utils';
import { createUuid } from '../src/utils/uuid.utils';

const dateErrors = (visitDate: string) => {
  const result = siteVisitSchema.safeParse({ visitDate });
  return result.success ? [] : result.error.issues.filter(issue => issue.path[0] === 'visitDate');
};

it('accepts today and earlier dates', () => {
  expect(dateErrors(todayIsoDate())).toEqual([]);
  expect(dateErrors('2024-02-29')).toEqual([]);
});

it.each(['', '28-02-2026', '2026-02-30', '2026-2-3', '2999-01-01'])('refuses "%s"', value => {
  expect(dateErrors(value).length).toBeGreaterThan(0);
});

it('names uploads with ids the server accepts', () => {
  const ids = Array.from({ length: 200 }, createUuid);
  ids.forEach(id =>
    expect(id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/),
  );
  expect(new Set(ids).size).toBe(200);
});
