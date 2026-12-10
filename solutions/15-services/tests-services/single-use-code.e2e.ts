// tests-services/single-use-code.e2e.ts
import { expect } from 'e2e';
import { test } from './fixtures';

test('accepts a code once and only for the inbox it was sent to', async ({ app, screen, services }) => {
  const inbox = await services.email.createInbox();
  const other = await services.email.createInbox();

  await app.open('/practice/email');
  const email = screen.getByRole('form', 'Send code').getByRole('textbox', 'Email');
  await email.fill(inbox.address);
  await screen.getByRole('button', 'Send verification code').tap();
  const { code } = await services.email.waitForEmail(inbox.address);

  const codeInput = screen.getByRole('textbox', 'Verification code');
  const verify = screen.getByRole('button', 'Verify code');

  await email.fill(other.address);
  await codeInput.fill(code);
  await verify.tap();
  await expect(screen.getByRole('alert')).toHaveText('Invalid verification code');

  await email.fill(inbox.address);
  await verify.tap();
  await expect(screen.getByRole('status')).toHaveText(`Verified ${inbox.address}`);

  await codeInput.fill(code);
  await verify.tap();
  await expect(screen.getByRole('alert')).toHaveText('Invalid verification code');

  expect(await services.email.received(inbox.address)).toHaveLength(1);
  expect(await services.email.received(other.address)).toHaveLength(0);
});
