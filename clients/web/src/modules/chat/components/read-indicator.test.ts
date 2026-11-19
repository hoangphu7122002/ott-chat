// @vitest-environment happy-dom
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { MemberDto } from '@chat/contract/api/member';
import { I18nProvider } from '@web/shared/i18n';
import { RECEIPT_DETAIL_LIMIT } from '@web/modules/chat/model/delivery-status';
import type { SentMessage } from '@web/modules/chat/model/types';
import { useMessagesStore } from '@web/stores/messagesStore';
import { useReadStateStore } from '@web/stores/readStateStore';
import { ReadIndicator } from './ReadIndicator';

/**
 * FR-3.7, D-165: the status under your own newest message — Sent, Delivered,
 * Seen — for a direct conversation and a group, and the sheet a group's line
 * opens. The decisions themselves are pinned in `model/delivery-status.test.ts`;
 * this is what a person can reach: which message carries a line, what it says,
 * and that the sheet lists names in the right groups, capped.
 */
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

vi.mock('@web/modules/auth', () => ({
  useAuthContext: () => ({ status: 'signedIn', user: { id: 'me', displayName: 'Me' } }),
}));

const CONVERSATION = 'c-1';

const sent = (seq: number, senderId: string): SentMessage => ({
  status: 'sent',
  id: `m-${seq}`,
  conversationId: CONVERSATION,
  senderId,
  senderDisplayName: null,
  kind: 'text',
  body: `message ${seq}`,
  clientMsgId: `client-${seq}`,
  seq,
  createdAt: '2026-11-18T10:00:00.000Z',
});

const member = (userId: string, lastReadSeq: number, lastDeliveredSeq: number): MemberDto => ({
  userId,
  role: 'member',
  joinedAtSeq: 0,
  lastReadSeq,
  lastDeliveredSeq,
  displayName: userId,
});

let container: HTMLElement;
let root: Root;

/** Mounts the indicator for each given message, as a thread does. */
async function renderFor(messages: readonly SentMessage[], members: readonly MemberDto[]): Promise<void> {
  useMessagesStore.getState().mergeMessages(CONVERSATION, messages);
  useReadStateStore.getState().setMembers(CONVERSATION, members);
  await act(async () => {
    root.render(
      createElement(I18nProvider, {
        initialLocale: 'en',
        children: messages.map((message) =>
          createElement(ReadIndicator, { key: message.id, message, isMine: message.senderId === 'me' }),
        ),
      }),
    );
  });
}

const text = () => container.textContent;
const line = () => container.querySelector('[aria-label]');
const groupOf = (key: string) => document.querySelector(`[data-receipt-group="${key}"]`);

beforeEach(() => {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(async () => {
  await act(async () => {
    root.unmount();
  });
  container.remove();
  useMessagesStore.getState().reset();
  useReadStateStore.getState().reset();
});

describe('a direct conversation: the one other person decides', () => {
  const mine = [sent(4, 'me')];

  it('says Sent until their device has stored the message', async () => {
    await renderFor(mine, [member('me', 4, 4), member('an', 0, 3)]);
    expect(text()).toBe('Sent');
    expect(line()?.getAttribute('aria-label')).toBe('sent');
  });

  it('says Delivered once their device has it and they have not read it', async () => {
    await renderFor(mine, [member('me', 4, 4), member('an', 0, 4)]);
    expect(text()).toBe('Delivered');
  });

  it('says Seen once they read it, and keeps the "seen by 1" label the qa suite reads', async () => {
    await renderFor(mine, [member('me', 4, 4), member('an', 4, 4)]);
    expect(text()).toBe('Seen');
    expect(line()?.getAttribute('aria-label')).toBe('seen by 1');
  });

  it('is plain text: with one other person there is no sheet to open', async () => {
    await renderFor(mine, [member('me', 4, 4), member('an', 0, 4)]);
    expect(container.querySelector('button')).toBeNull();
  });
});

describe('under one message only', () => {
  it('shows the status under the newest own message, and nothing under older ones', async () => {
    await renderFor([sent(1, 'me'), sent(2, 'an'), sent(3, 'me')], [member('me', 3, 3), member('an', 0, 3)]);
    expect(container.querySelectorAll('[aria-label]')).toHaveLength(1);
    expect(text()).toBe('Delivered');
  });

  it('keeps Seen under the newest message that was read, and Sent under a newer unread one', async () => {
    await renderFor([sent(1, 'me'), sent(2, 'me')], [member('me', 2, 2), member('an', 1, 1)]);
    const labels = [...container.querySelectorAll('[aria-label]')].map((el) => el.getAttribute('aria-label'));
    expect(labels).toEqual(['seen by 1', 'sent']);
  });

  it('draws nothing under somebody else’s message', async () => {
    await renderFor([sent(1, 'an')], [member('me', 1, 1), member('an', 1, 1)]);
    expect(text()).toBe('');
  });
});

describe('a group: every other live member decides, and the line opens a sheet', () => {
  const group = (...others: MemberDto[]) => [member('me', 9, 9), ...others];

  it('is Sent while one member has stored nothing, Delivered once all have', async () => {
    await renderFor([sent(9, 'me')], group(member('an', 0, 9), member('bo', 0, 2)));
    expect(text()).toBe('Sent');
    await renderFor([sent(9, 'me')], group(member('an', 0, 9), member('bo', 0, 9)));
    expect(text()).toBe('Delivered');
  });

  it('keeps the existing "Seen by N" for a partial read, and says "Seen by all" at the end', async () => {
    await renderFor([sent(9, 'me')], group(member('an', 9, 9), member('bo', 0, 9), member('cy', 0, 9)));
    expect(text()).toBe('Seen by an');
    expect(line()?.getAttribute('aria-label')).toBe('seen by 1');

    await renderFor([sent(9, 'me')], group(member('an', 9, 9), member('bo', 9, 9), member('cy', 9, 9)));
    expect(text()).toBe('Seen by all');
  });

  it('opens a sheet with Seen / Delivered / Not yet delivered, from the cursors alone', async () => {
    await renderFor(
      [sent(9, 'me')],
      group(member('an', 9, 9), member('bo', 3, 9), member('cy', 0, 4), member('di', 0, 0)),
    );

    await act(async () => {
      container.querySelector('button')?.click();
    });

    expect(groupOf('seen')?.textContent).toContain('an');
    expect(groupOf('delivered')?.textContent).toContain('bo');
    expect(groupOf('pending')?.textContent).toContain('cy');
    expect(groupOf('pending')?.textContent).toContain('di');
    expect(document.querySelector('dialog')?.textContent).toContain('Delivered to 2 of 4');
    // A cursor cannot say when: no clock anywhere in the sheet.
    expect(document.querySelector('dialog')?.textContent).not.toMatch(/\d{1,2}:\d{2}/);
  });

  it('omits an empty group rather than drawing an empty heading', async () => {
    await renderFor([sent(9, 'me')], group(member('an', 9, 9), member('bo', 9, 9)));
    await act(async () => {
      container.querySelector('button')?.click();
    });
    expect(groupOf('seen')).not.toBeNull();
    expect(groupOf('delivered')).toBeNull();
    expect(groupOf('pending')).toBeNull();
  });

  it('caps a big group’s list and says how many more', async () => {
    const many = Array.from({ length: RECEIPT_DETAIL_LIMIT + 12 }, (_, i) => member(`p${i}`, 0, 0));
    await renderFor([sent(9, 'me')], group(...many));
    await act(async () => {
      container.querySelector('button')?.click();
    });

    expect(groupOf('pending')?.querySelectorAll('li')).toHaveLength(RECEIPT_DETAIL_LIMIT + 1);
    expect(groupOf('pending')?.textContent).toContain('and 12 more');
  });
});

describe('in Vietnamese', () => {
  it('names the three states Đã gửi, Đã nhận, Đã xem', async () => {
    useMessagesStore.getState().mergeMessages(CONVERSATION, [sent(4, 'me')]);
    const words: string[] = [];
    for (const roster of [
      [member('me', 4, 4), member('an', 0, 0)],
      [member('me', 4, 4), member('an', 0, 4)],
      [member('me', 4, 4), member('an', 4, 4)],
    ]) {
      useReadStateStore.getState().setMembers(CONVERSATION, roster);
      await act(async () => {
        root.render(
          createElement(I18nProvider, {
            initialLocale: 'vi',
            children: createElement(ReadIndicator, { message: sent(4, 'me'), isMine: true }),
          }),
        );
      });
      words.push(text() ?? '');
    }
    expect(words).toEqual(['Đã gửi', 'Đã nhận', 'Đã xem']);
  });
});
