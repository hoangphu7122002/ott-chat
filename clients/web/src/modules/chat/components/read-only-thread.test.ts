// @vitest-environment happy-dom
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ConversationDto } from '@chat/contract/api/conversation';
import { I18nProvider } from '@web/shared/i18n';
import type { SentMessage } from '@web/modules/chat/model/types';
import { useConversationsStore } from '@web/stores/conversationsStore';
import { MessageFooter } from './MessageFooter';

/**
 * D-163 / BUG-015: out of a group the thread is read-only. The footer is the one
 * place a message offers writes (reactions, reply, edit, retract, ask AI), so on
 * a left thread it offers none and the pills are shown but cannot be pressed.
 */
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const GROUP = 'c-group';
const chatService = { reactToMessage: vi.fn(), removeReaction: vi.fn() };
vi.mock('@web/modules/chat/hooks/useChatService', () => ({ useChatService: () => chatService }));
vi.mock('@web/modules/auth', () => ({
  useAuthContext: () => ({ status: 'signedIn', user: { id: 'u-me', displayName: 'Me' } }),
}));
vi.mock('@web/modules/chat/hooks/useMessageTranslation', () => ({
  useMessageTranslation: () => ({ translateEnabled: false, requestTranslate: vi.fn() }),
}));
vi.mock('@web/modules/chat/hooks/useAiAssistant', () => ({
  useAiAssistant: () => ({ smartReplyEnabled: false, requestAsk: vi.fn() }),
}));
vi.mock('./MessageActions', () => ({ MessageActions: () => null }));
vi.mock('./ReplyAction', () => ({ ReplyAction: () => null }));

const conversation = (left: boolean): ConversationDto => ({
  id: GROUP,
  kind: 'group',
  name: 'Book club',
  avatarUrl: null,
  ownerId: 'u-an',
  createdAt: '2026-11-18T09:00:00.000Z',
  lastMessageAt: '2026-11-18T10:00:00.000Z',
  lastMessagePreview: 'hi',
  lastMessageSenderId: 'u-an',
  lastMessageSenderDisplayName: 'An',
  unreadCount: 0,
  peerUserId: null,
  peerDisplayName: null,
  ...(left && { left: true }),
});

const message: SentMessage = {
  status: 'sent',
  id: 'm1',
  conversationId: GROUP,
  senderId: 'u-an',
  senderDisplayName: 'An',
  kind: 'text',
  body: 'meet at 7',
  clientMsgId: 'x',
  seq: 1,
  createdAt: '2026-11-18T10:00:00.000Z',
  reactions: [{ code: 'like', count: 2, mine: false }],
};

let container: HTMLElement;
let root: Root;

async function render(): Promise<void> {
  await act(async () => {
    root.render(
      createElement(I18nProvider, {
        initialLocale: 'en',
        children: createElement(MessageFooter, { message, isMine: false }),
      }),
    );
  });
}

const addReaction = () => container.querySelector('button[aria-label="Add reaction"]');
const chip = () => container.querySelector<HTMLButtonElement>('button[aria-pressed]');

beforeEach(() => {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  chatService.reactToMessage.mockReset();
  chatService.removeReaction.mockReset();
});

afterEach(async () => {
  await act(async () => {
    root.unmount();
  });
  container.remove();
});

describe('MessageFooter on a thread the member has left (D-163)', () => {
  it('offers no reaction trigger, and shows the existing pills as inert', async () => {
    useConversationsStore.setState({ conversations: [conversation(true)], loaded: true });
    await render();

    expect(addReaction()).toBeNull();
    expect(chip()?.disabled).toBe(true);
    await act(async () => {
      chip()?.click();
    });
    expect(chatService.reactToMessage).not.toHaveBeenCalled();
    expect(chatService.removeReaction).not.toHaveBeenCalled();
  });

  it('offers the trigger and a pressable pill on a live thread', async () => {
    useConversationsStore.setState({ conversations: [conversation(false)], loaded: true });
    await render();

    expect(addReaction()).not.toBeNull();
    expect(chip()?.disabled).toBe(false);
  });

  it('gets the trigger back, without a reload, when the list says the member is back in (rejoin)', async () => {
    useConversationsStore.setState({ conversations: [conversation(true)], loaded: true });
    await render();
    expect(addReaction()).toBeNull();

    await act(async () => {
      useConversationsStore.getState().setConversations([conversation(false)]);
    });
    expect(addReaction()).not.toBeNull();
  });
});
