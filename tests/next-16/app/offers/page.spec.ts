import { expect, test } from '@playwright/test';
import { port } from '../../port';

test('only visitors without a session can see an offer', async ({
  request,
}) => {
  for (const [session, heading] of [
    ['on', 'member none'],
    ['off', 'visitor discount'],
  ] as const) {
    const response = await request.get(
      `http://localhost:${port}/offers/plans`,
      { headers: { 'x-test-session': session, 'x-offer': 'discount' } },
    );
    expect(response.status()).toBe(200);
    expect(await response.text()).toContain(`<h1>${heading}</h1>`);
  }
});
