jest.mock('../src/api', () => ({ api: { post: jest.fn(), get: jest.fn() } }));
jest.mock('../src/services/storage/siteVisitDraftStorage', () => ({}));

import { api } from '../src/api';
import { completeSurvey } from '../src/mutations/site-visit/useSaveSiteVisitMutation';

const refused = new Error('The site visit has already been completed');

it('accepts a retry of a visit that already went through', async () => {
  (api.post as jest.Mock).mockRejectedValue(refused);
  (api.get as jest.Mock).mockResolvedValue({ data: { data: { surveyCompletedAt: '2026-12-25' } } });
  await expect(completeSurvey('c1')).resolves.toBeUndefined();
});

it.each([
  ['the visit is still open', () => Promise.resolve({ data: { data: { surveyCompletedAt: null } } })],
  ['the server cannot be asked', () => Promise.reject(new Error('offline'))],
])('reports the failure when %s', async (_name, answer) => {
  (api.post as jest.Mock).mockRejectedValue(refused);
  (api.get as jest.Mock).mockImplementation(answer);
  await expect(completeSurvey('c1')).rejects.toBe(refused);
});
