// 第 05 章「自分でやってみる」の解答例: Add が送る POST /api/todos を waitForRequest と response.request で確かめる。自分で書いてから見ること。
import { test } from '@e2e-dev/web';
import { expect } from 'e2e';

test('Add sends the title in a POST request', async ({ app, browser, screen }) => {
  await app.open('/todos');
  await screen.getByLabel('New todo').fill('Sent by Add');
  const [request] = await Promise.all([
    browser.waitForRequest({ method: 'POST', url: '**/api/todos' }),
    screen.getByRole('button', 'Add').tap(),
  ]);
  expect(JSON.parse(request.postData ?? '{}')).toEqual({ title: 'Sent by Add' });
});

test('the response carries the request that produced it', async ({ app, browser, screen }) => {
  await app.open('/todos');
  await screen.getByLabel('New todo').fill('Answered by the server');
  const [response] = await Promise.all([
    browser.waitForResponse({ method: 'POST', url: '**/api/todos' }),
    screen.getByRole('button', 'Add').tap(),
  ]);
  expect(response.status).toBe(201);
  expect(response.request.method).toBe('POST');
  expect(JSON.parse(response.request.postData ?? '{}')).toEqual({ title: 'Answered by the server' });
});
