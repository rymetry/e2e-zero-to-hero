// 第 16 章「一緒にやってみる」「自分でやってみる」の 2 セッション協調テスト。
import { launch } from '@e2e-dev/core';
import { test } from '@e2e-dev/web';
import { web } from '@e2e-dev/web/engine';
import { expect } from 'e2e';

test('exchanges messages and completes approval across two independent sessions', async ({ app, screen }) => {
  await app.open('/practice/collab');
  await expect(screen.getByRole('heading', 'Shared room', { level: 1 })).toBeVisible();

  const setup = screen.getByRole('region', 'Room setup');
  await setup.getByRole('button', 'Generate room').tap();
  const roomId = await setup.getByRole('textbox', 'Room ID').inputValue();
  expect(roomId).toMatch(/^[A-Za-z0-9_-]{4,64}$/);

  await setup.getByRole('textbox', 'Display name').fill('Alice');
  await setup.getByRole('button', 'Join room').tap();

  const aliceApproval = screen.getByRole('region', 'Approval handoff');
  const aliceChat = screen.getByRole('region', 'Room chat');
  await expect(aliceApproval.getByRole('status', 'Approval status')).toHaveText('No request yet');

  // Node.js 22.22.3 以上と 24.8 以上の両方でそのまま動くよう try / finally で後始末する
  const host = await launch(web(), { app: { url: app.baseUrl } });
  try {
    const peer = await host.newSession();
    await peer.app.open(`/practice/collab?room=${encodeURIComponent(roomId)}`);

    const peerSetup = peer.screen.getByRole('region', 'Room setup');
    await expect(peerSetup.getByRole('textbox', 'Room ID')).toHaveValue(roomId);
    await peerSetup.getByRole('textbox', 'Display name').fill('Bob');
    await peerSetup.getByRole('button', 'Join room').tap();

    const peerApproval = peer.screen.getByRole('region', 'Approval handoff');
    const peerChat = peer.screen.getByRole('region', 'Room chat');
    await expect(peerApproval.getByRole('status', 'Approval status')).toHaveText('No request yet');

    await aliceChat.getByRole('textbox', 'Message').fill('Hello from Alice');
    await aliceChat.getByRole('button', 'Send message').tap();
    await expect(aliceChat.getByRole('textbox', 'Message')).toHaveValue('');
    await expect(peerChat.getByRole('list', 'Messages').getByRole('listitem')).toHaveText([
      'Alice: Hello from Alice',
    ]);

    await peerChat.getByRole('textbox', 'Message').fill('Ready to review');
    await peerChat.getByRole('button', 'Send message').tap();
    await expect(aliceChat.getByRole('list', 'Messages').getByRole('listitem')).toHaveText([
      'Alice: Hello from Alice',
      'Bob: Ready to review',
    ]);

    await aliceApproval.getByRole('button', 'Request approval').tap();
    await expect(aliceApproval.getByRole('status', 'Approval status')).toHaveText('Pending approval from Alice');
    await expect(peerApproval.getByRole('status', 'Approval status')).toHaveText('Pending approval from Alice');

    // 同じセッション内で表示名を変えて承認を押しても、サーバー側の sid 判定で拒否される
    await setup.getByRole('textbox', 'Display name').fill('Bob');
    await aliceApproval.getByRole('button', 'Approve request').tap();
    await expect(screen.getByRole('alert')).toHaveText('Approver must be a different session');
    await expect(aliceApproval.getByRole('status', 'Approval status')).toHaveText('Pending approval from Alice');

    await peerApproval.getByRole('button', 'Approve request').tap();
    await expect(peerApproval.getByRole('status', 'Approval status')).toHaveText('Approved by Bob');
    await expect(aliceApproval.getByRole('status', 'Approval status')).toHaveText('Approved by Bob');
  } finally {
    await host.close();
  }
});
