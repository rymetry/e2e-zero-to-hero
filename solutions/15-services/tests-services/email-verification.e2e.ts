// tests-services/email-verification.e2e.ts
import { expect } from 'e2e';
import { test } from './fixtures';

test('verifies the code the backend sent to a unique inbox', async ({ app, screen, services }) => {
  const inbox = await services.email.createInbox();

  await app.open('/practice/email');
  const sendForm = screen.getByRole('form', 'Send code');
  await sendForm.getByRole('textbox', 'Email').fill(inbox.address);
  await sendForm.getByRole('button', 'Send verification code').tap();
  await expect(screen.getByRole('status')).toHaveText(`Verification code sent to ${inbox.address}`);

  const delivered = await services.email.waitForEmail(inbox.address);
  expect(delivered.subject).toBe('Your verification code');
  expect(delivered.code).toMatch(/^\d{6}$/);

  const verifyForm = screen.getByRole('form', 'Verify code');
  await verifyForm.getByRole('textbox', 'Verification code').fill(delivered.code);
  await verifyForm.getByRole('button', 'Verify code').tap();
  await expect(screen.getByRole('status')).toHaveText(`Verified ${inbox.address}`);
});
