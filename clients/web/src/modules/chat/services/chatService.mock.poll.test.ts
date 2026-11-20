import { describe, expect, it } from 'vitest';
import { createMockChatService } from './chatService.mock';

/** The mock answers polls and link previews the way the real service's contract says. */
describe('the mock chat service and polls (FR-5.17)', () => {
  const send = async (service: ReturnType<typeof createMockChatService>, multiple = false) => {
    const sent = await service.sendMessage('seed-direct-1', {
      kind: 'poll',
      body: 'Lunch?',
      clientMsgId: `poll-${Math.random()}`,
      poll: { options: ['Pho', 'Bun'], multiple },
    });
    if (!sent.ok) throw new Error('send failed');
    return sent.value;
  };

  it('stores the poll with o1.. ids and no votes', async () => {
    const message = await send(createMockChatService('me'));
    expect(message.poll?.options.map((o) => [o.id, o.count])).toEqual([
      ['o1', 0],
      ['o2', 0],
    ]);
  });

  it('a vote replaces the whole choice, and [] withdraws', async () => {
    const service = createMockChatService('me');
    const message = await send(service);
    const first = await service.votePoll(message.conversationId, message.id, ['o1']);
    expect(first.ok && first.value.options[0]).toMatchObject({ count: 1, mine: true });
    const second = await service.votePoll(message.conversationId, message.id, ['o2']);
    expect(second.ok && second.value.options.map((o) => o.count)).toEqual([0, 1]);
    const none = await service.votePoll(message.conversationId, message.id, []);
    expect(none.ok && none.value.voterCount).toBe(0);
  });

  it('refuses two ids on a single-choice poll and votes on a closed one', async () => {
    const service = createMockChatService('me');
    const message = await send(service);
    const two = await service.votePoll(message.conversationId, message.id, ['o1', 'o2']);
    expect(two.ok).toBe(false);
    const closed = await service.closePoll(message.conversationId, message.id);
    expect(closed.ok && closed.value.closedAt).toBeDefined();
    const late = await service.votePoll(message.conversationId, message.id, ['o1']);
    expect(!late.ok && late.error.code).toBe('CONFLICT');
  });
});

describe('the mock chat service and link previews (FR-5.16)', () => {
  it('answers a fixed card for example.com and null for any other page', async () => {
    const service = createMockChatService('me');
    const card = await service.getLinkPreview('https://example.com/page');
    expect(card.ok && card.value.preview).toMatchObject({ host: 'example.com', title: 'Example Domain' });
    const none = await service.getLinkPreview('https://other.test/');
    expect(none.ok && none.value.preview).toBeNull();
    expect((await service.getLinkPreview('ftp://example.com')).ok).toBe(false);
  });
});
