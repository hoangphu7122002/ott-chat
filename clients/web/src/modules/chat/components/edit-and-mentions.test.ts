// @vitest-environment happy-dom
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ConversationDto } from '@chat/contract/api/conversation';
import type { MemberDto } from '@chat/contract/api/member';
import type { SendMessageRequest } from '@chat/contract/api/message';
import { I18nProvider } from '@web/shared/i18n';
import type { SentMessage } from '@web/modules/chat/model/types';
import { useConversationsStore } from '@web/stores/conversationsStore';
import { useEditStore } from '@web/stores/editStore';
import { useMessagesStore } from '@web/stores/messagesStore';
import { useReadStateStore } from '@web/stores/readStateStore';
import { Composer } from './Composer';
import { ConversationListItem } from './ConversationListItem';
import { MentionPicker } from './MentionPicker';
import { MessageBubble } from './MessageBubble';
import { MessageBody } from './MessageBody';

/**
 * FR-5.12 (edit) and FR-5.13 (@mentions), at the component level: what a user
 * can reach that a pure function cannot express — the picker opening on `@`, the
 * keyboard driving it, the send carrying the mentions, the edited label, the
 * highlighted names. The rules underneath are tested in `model/`.
 */
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const ME = 'u-me';
const AN = 'u-an';
const BINH = 'u-binh';
const GROUP = 'c-group';

vi.mock('@web/modules/auth', () => ({
  useAuthContext: () => ({
    status: 'signedIn',
    user: { id: 'u-me', email: 'me@example.test', displayName: 'Phú' },
  }),
}));

const editMessage = vi.fn();
const listConversations = vi.fn(async () => ({ ok: true, value: [] }));
vi.mock('@web/modules/chat/hooks/useChatService', () => ({
  useChatService: () => ({ editMessage, listConversations, getMediaUploadUrl: vi.fn() }),
}));

vi.mock('@tanstack/react-router', () => ({
  getRouteApi: () => ({ useParams: () => ({ conversationId: 'c-group' }) }),
  Link: ({ children }: { children?: unknown }) => children,
}));

// A bubble's footer, attachment, quote, translation and receipt each bring their own hooks and
// services; none is what these tests are about.
vi.mock('./MessageFooter', () => ({ MessageFooter: () => null }));
vi.mock('./MessageAttachment', () => ({ MessageAttachment: () => null }));
vi.mock('./MessageTranslation', () => ({ MessageTranslation: () => null }));
vi.mock('./ReadIndicator', () => ({ ReadIndicator: () => null }));
vi.mock('./ReplyQuote', () => ({ ReplyQuote: () => null }));

const member = (userId: string, displayName: string): MemberDto => ({
  userId,
  role: 'member',
  joinedAtSeq: 0,
  lastReadSeq: 0,
  lastDeliveredSeq: 0,
  displayName,
  avatarUrl: null,
});

const group = (over: Partial<ConversationDto> = {}): ConversationDto => ({
  id: GROUP,
  kind: 'group',
  name: 'Book club',
  avatarUrl: null,
  ownerId: ME,
  createdAt: '2026-11-18T09:00:00.000Z',
  lastMessageAt: '2026-11-18T10:00:00.000Z',
  lastMessagePreview: 'hi @Phú',
  lastMessageSenderId: AN,
  lastMessageSenderDisplayName: 'An',
  unreadCount: 2,
  peerUserId: null,
  peerDisplayName: null,
  ...over,
});

const sent = (over: Partial<SentMessage> = {}): SentMessage => ({
  status: 'sent',
  id: 'm1',
  conversationId: GROUP,
  senderId: AN,
  senderDisplayName: 'An',
  kind: 'text',
  body: 'meet at 7',
  clientMsgId: 'x',
  seq: 1,
  createdAt: '2026-11-18T10:00:00.000Z',
  ...over,
});

let container: HTMLElement;
let root: Root;

async function render(element: React.ReactElement): Promise<void> {
  await act(async () => {
    root.render(createElement(I18nProvider, { initialLocale: 'en', children: element }));
  });
}

/** Types into the composer the way a browser does: set the value and caret, then fire `input`. */
async function type(box: HTMLTextAreaElement, value: string, caret = value.length): Promise<void> {
  await act(async () => {
    const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')?.set;
    setter?.call(box, value);
    box.setSelectionRange(caret, caret);
    box.dispatchEvent(new Event('input', { bubbles: true }));
  });
}

async function press(box: HTMLTextAreaElement, key: string): Promise<void> {
  await act(async () => {
    box.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }));
  });
}

const textbox = (): HTMLTextAreaElement => {
  const el = container.querySelector('textarea');
  if (!el) throw new Error('no composer');
  return el;
};
const options = (): HTMLElement[] => [...container.querySelectorAll<HTMLElement>('[role="option"]')];
/** What each option says — its name, not the initials the avatar beside it draws. */
const names = (): (string | null | undefined)[] =>
  options().map((o) => o.querySelector('span.ellipsis')?.textContent);

beforeEach(() => {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  window.localStorage.clear();
  editMessage.mockReset();
  useConversationsStore.setState({ conversations: [group()], loaded: true });
  useReadStateStore.setState({
    membersByConversation: {
      [GROUP]: [member(ME, 'Phú'), member(AN, 'An Nguyễn'), member(BINH, 'Bình Trần')],
    },
    formerMembersByConversation: {},
  });
  useMessagesStore.getState().reset();
  useEditStore.setState({ editingByConversation: {} });
});

afterEach(async () => {
  await act(async () => {
    root.unmount();
  });
  container.remove();
});

describe('the mention picker in the composer (FR-5.13)', () => {
  it('opens on @ in a group as a listbox of the other members — never the caller', async () => {
    await render(createElement(Composer, { onSend: vi.fn() }));
    const box = textbox();

    await type(box, '@');

    const list = container.querySelector('[role="listbox"]');
    expect(list).not.toBeNull();
    expect(names()).toEqual(['An Nguyễn', 'Bình Trần']);
    // The text box names the list and its highlighted option, and keeps the focus (ARIA listbox popup).
    expect(box.getAttribute('aria-controls')).toBe(list?.id);
    expect(box.getAttribute('aria-activedescendant')).toBe(options()[0]?.id);
    expect(options()[0]?.getAttribute('aria-selected')).toBe('true');
    expect(options()[1]?.getAttribute('aria-selected')).toBe('false');
  });

  it('narrows as letters are typed, ignoring accents', async () => {
    await render(createElement(Composer, { onSend: vi.fn() }));

    await type(textbox(), 'hi @binh');

    expect(names()).toEqual(['Bình Trần']);
  });

  it('is driven from the keyboard: arrows move the highlight, Enter inserts the name and sends nothing', async () => {
    const onSend = vi.fn();
    await render(createElement(Composer, { onSend }));
    const box = textbox();
    await type(box, 'cc @');

    await press(box, 'ArrowDown');
    expect(box.getAttribute('aria-activedescendant')).toBe(options()[1]?.id);
    await press(box, 'ArrowDown'); // wraps
    expect(box.getAttribute('aria-activedescendant')).toBe(options()[0]?.id);
    await press(box, 'ArrowUp'); // wraps back
    await press(box, 'Enter');

    expect(box.value).toBe('cc @Bình Trần ');
    expect(container.querySelector('[role="listbox"]')).toBeNull();
    expect(onSend).not.toHaveBeenCalled();
  });

  it('Tab picks too, and Escape closes the picker without losing what was typed', async () => {
    await render(createElement(Composer, { onSend: vi.fn() }));
    const box = textbox();

    await type(box, '@a');
    await press(box, 'Escape');
    expect(container.querySelector('[role="listbox"]')).toBeNull();
    expect(box.value).toBe('@a');

    await type(box, '');
    await type(box, '@');
    await press(box, 'Tab');
    expect(box.value).toBe('@An Nguyễn ');
  });

  it('a mouse pick on an option inserts the name', async () => {
    await render(createElement(Composer, { onSend: vi.fn() }));
    const box = textbox();
    await type(box, '@');

    await act(async () => {
      options()[1]?.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true }));
    });

    expect(box.value).toBe('@Bình Trần ');
  });

  it('sends the mentions with their ranges in the trimmed text', async () => {
    const onSend = vi.fn<(request: SendMessageRequest) => void>();
    await render(createElement(Composer, { onSend }));
    const box = textbox();
    await type(box, '  hey @');
    await press(box, 'Enter'); // picks An
    await type(box, `${box.value}ok`);

    await act(async () => {
      container.querySelector('form')?.requestSubmit();
    });

    expect(onSend).toHaveBeenCalledTimes(1);
    const request = onSend.mock.calls[0]?.[0];
    expect(request?.body).toBe('hey @An Nguyễn ok');
    expect(request?.mentions).toEqual([{ userId: AN, start: 4, length: 10 }]);
    expect(request?.body.slice(4, 14)).toBe('@An Nguyễn');
  });

  it('drops a mention whose name was edited away before sending', async () => {
    const onSend = vi.fn<(request: SendMessageRequest) => void>();
    await render(createElement(Composer, { onSend }));
    const box = textbox();
    await type(box, '@');
    await press(box, 'Enter');
    await type(box, '@An Nguy and more');

    await act(async () => {
      container.querySelector('form')?.requestSubmit();
    });

    expect(onSend.mock.calls[0]?.[0].mentions).toBeUndefined();
  });

  it('never opens in a direct conversation', async () => {
    useConversationsStore.setState({ conversations: [group({ kind: 'direct' })], loaded: true });
    await render(createElement(Composer, { onSend: vi.fn() }));

    await type(textbox(), '@');

    expect(container.querySelector('[role="listbox"]')).toBeNull();
  });

  it('does not open for an @ inside an email address', async () => {
    await render(createElement(Composer, { onSend: vi.fn() }));

    await type(textbox(), 'write to me@');

    expect(container.querySelector('[role="listbox"]')).toBeNull();
  });
});

describe('editing a message (FR-5.12)', () => {
  const mine = sent({ id: 'mine', senderId: ME, senderDisplayName: 'Phú', body: 'meet at 7' });

  async function startEdit(message: SentMessage): Promise<HTMLTextAreaElement> {
    useMessagesStore.getState().mergeMessages(GROUP, [message]);
    await render(createElement(Composer, { onSend: vi.fn() }));
    await act(async () => {
      useEditStore.getState().startEdit(GROUP, message.id);
    });
    return textbox();
  }

  it('opens the composer on the message text with an edit bar and a Save button', async () => {
    const box = await startEdit(mine);

    expect(box.value).toBe('meet at 7');
    expect(container.querySelector('[data-edit-bar]')?.textContent).toContain('Editing message');
    expect(container.querySelector('button[aria-label="Save changes"]')).not.toBeNull();
    expect(container.querySelector('button[aria-label="Send"]')).toBeNull();
  });

  it('saves the new text through the service and merges the answer, with editedAt', async () => {
    editMessage.mockResolvedValue({
      ok: true,
      value: { ...mine, status: undefined, body: 'meet at 8', editedAt: '2026-11-18T10:02:00.000Z' },
    });
    const box = await startEdit(mine);
    await type(box, 'meet at 8');

    await act(async () => {
      container.querySelector('form')?.requestSubmit();
    });

    expect(editMessage).toHaveBeenCalledWith(GROUP, 'mine', { body: 'meet at 8' });
    const stored = useMessagesStore.getState().byConversation[GROUP]?.messages[0] as SentMessage;
    expect(stored.body).toBe('meet at 8');
    expect(stored.editedAt).toBe('2026-11-18T10:02:00.000Z');
    expect(container.querySelector('[data-edit-bar]')).toBeNull();
  });

  it('shows the server’s refusal and stays open, so the text is not lost', async () => {
    editMessage.mockResolvedValue({
      ok: false,
      error: { code: 'FORBIDDEN', message: 'this message can no longer be edited' },
    });
    const box = await startEdit(mine);
    await type(box, 'too late');

    await act(async () => {
      container.querySelector('form')?.requestSubmit();
    });

    expect(container.querySelector('[role="alert"]')?.textContent).toContain('can no longer be edited');
    expect(textbox().value).toBe('too late');
    expect(container.querySelector('[data-edit-bar]')).not.toBeNull();
  });

  it('Escape leaves the edit and puts back the draft that was in the box', async () => {
    useMessagesStore.getState().mergeMessages(GROUP, [mine]);
    await render(createElement(Composer, { onSend: vi.fn() }));
    const box = textbox();
    await type(box, 'half a thought');
    await act(async () => {
      useEditStore.getState().startEdit(GROUP, 'mine');
    });
    expect(textbox().value).toBe('meet at 7');

    await press(textbox(), 'Escape');

    expect(textbox().value).toBe('half a thought');
    expect(container.querySelector('[data-edit-bar]')).toBeNull();
    expect(editMessage).not.toHaveBeenCalled();
  });

  it('saving unchanged text just leaves the edit — no request, no “edited” label', async () => {
    await startEdit(mine);

    await act(async () => {
      container.querySelector('form')?.requestSubmit();
    });

    expect(editMessage).not.toHaveBeenCalled();
    expect(container.querySelector('[data-edit-bar]')).toBeNull();
  });

  it('keeps a mention the edit leaves alone, and sends it with the new range', async () => {
    const mentioned = sent({
      id: 'mine',
      senderId: ME,
      body: 'hi @An Nguyễn',
      mentions: [{ userId: AN, start: 3, length: 10 }],
    });
    editMessage.mockResolvedValue({ ok: true, value: { ...mentioned, body: 'oh hi @An Nguyễn' } });
    const box = await startEdit(mentioned);
    await type(box, 'oh hi @An Nguyễn');

    await act(async () => {
      container.querySelector('form')?.requestSubmit();
    });

    expect(editMessage).toHaveBeenCalledWith(GROUP, 'mine', {
      body: 'oh hi @An Nguyễn',
      mentions: [{ userId: AN, start: 6, length: 10 }],
    });
  });
});

describe('the edited label (FR-5.12)', () => {
  it('shows "(edited)" on an edited message, with the time as its title', async () => {
    await render(
      createElement(MessageBubble, {
        message: sent({ editedAt: '2026-11-18T10:02:00.000Z' }),
        isMine: false,
      }),
    );

    const label = container.querySelector('[data-testid="edited-label"]');
    expect(label?.textContent).toBe('(edited)');
    expect(label?.getAttribute('title')).toContain('Edited at');
  });

  it('shows nothing on a message that was never edited', async () => {
    await render(createElement(MessageBubble, { message: sent(), isMine: false }));
    expect(container.querySelector('[data-testid="edited-label"]')).toBeNull();
  });

  it('shows nothing on a retracted message, even one that carries editedAt', async () => {
    await render(
      createElement(MessageBubble, {
        message: sent({
          body: '',
          editedAt: '2026-11-18T10:02:00.000Z',
          retractedAt: '2026-11-18T10:03:00.000Z',
        }),
        isMine: false,
      }),
    );
    expect(container.querySelector('[data-testid="edited-label"]')).toBeNull();
  });

  it('is in Vietnamese in the Vietnamese catalogue', async () => {
    await act(async () => {
      root.render(
        createElement(I18nProvider, {
          initialLocale: 'vi',
          children: createElement(MessageBubble, {
            message: sent({ editedAt: '2026-11-18T10:02:00.000Z' }),
            isMine: false,
          }),
        }),
      );
    });
    expect(container.querySelector('[data-testid="edited-label"]')?.textContent).toBe('(đã chỉnh sửa)');
  });
});

describe('mentions drawn in a bubble (FR-5.13)', () => {
  const mentionedBody = sent({
    body: 'hi @Phú and @Bình!',
    mentions: [
      { userId: ME, start: 3, length: 4 },
      { userId: BINH, start: 12, length: 5 },
    ],
  });

  it('highlights each stored mention and leaves the words around it intact', async () => {
    await render(createElement(MessageBubble, { message: mentionedBody, isMine: false }));

    const marks = [...container.querySelectorAll('[data-mention]')];
    expect(marks.map((m) => [m.getAttribute('data-mention'), m.textContent])).toEqual([
      [ME, '@Phú'],
      [BINH, '@Bình'],
    ]);
    expect(container.querySelector('p.whitespace-pre-wrap')?.textContent).toBe('hi @Phú and @Bình!');
  });

  it('rings the mention of the reader, so their own name stands out', async () => {
    await render(createElement(MessageBubble, { message: mentionedBody, isMine: false }));

    const mine = container.querySelector(`[data-mention="${ME}"]`);
    const theirs = container.querySelector(`[data-mention="${BINH}"]`);
    expect(mine?.className).toContain('ring-1');
    expect(theirs?.className).not.toContain('ring-1');
  });

  it('uses the sent-bubble wash in the sender’s own bubble', async () => {
    await render(createElement(MessageBubble, { message: { ...mentionedBody, senderId: ME }, isMine: true }));
    expect(container.querySelector('[data-mention]')?.className).toContain('bg-mention-self-bg');
  });

  it('draws plain text, not marks, when nobody is mentioned', async () => {
    await render(
      createElement(MessageBody, { body: 'just words', mentions: undefined, isMine: false, selfId: ME }),
    );
    expect(container.textContent).toBe('just words');
    expect(container.querySelector('[data-mention]')).toBeNull();
  });

  it('does not highlight a name just because the text says it: only a stored range counts', async () => {
    await render(createElement(MessageBubble, { message: sent({ body: 'ask @Bình later' }), isMine: false }));
    expect(container.querySelector('[data-mention]')).toBeNull();
  });
});

describe('the picker on its own', () => {
  it('picks on mousedown and reports the hovered option', async () => {
    const onPick = vi.fn();
    const onHover = vi.fn();
    await render(
      createElement(MentionPicker, {
        candidates: [
          { userId: AN, displayName: 'An Nguyễn' },
          { userId: BINH, displayName: 'Bình Trần' },
        ],
        activeId: AN,
        onPick,
        onHover,
      }),
    );

    await act(async () => {
      options()[1]?.dispatchEvent(new MouseEvent('mouseover', { bubbles: true }));
      options()[1]?.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true }));
    });

    expect(onPick).toHaveBeenCalledWith({ userId: BINH, displayName: 'Bình Trần' });
    expect(container.querySelector('[role="status"]')?.textContent).toBe('2 members to mention');
  });
});

describe('the @ marker in the conversation list (FR-5.13)', () => {
  it('shows a labelled @ badge beside the unread count when an unread message mentions the caller', async () => {
    await render(createElement(ConversationListItem, { conversation: group({ hasUnreadMention: true }) }));

    const badge = container.querySelector('[data-testid="mention-badge"]');
    expect(badge?.textContent).toBe('@');
    expect(badge?.getAttribute('aria-label')).toBe('You were mentioned');
    expect(container.querySelector('[data-testid="unread-badge"]')?.textContent).toBe('2');
  });

  it('shows no @ badge otherwise', async () => {
    await render(createElement(ConversationListItem, { conversation: group() }));
    expect(container.querySelector('[data-testid="mention-badge"]')).toBeNull();
  });

  it('keeps the @ badge on a muted conversation: being named is what mute must not hide', async () => {
    await render(
      createElement(ConversationListItem, {
        conversation: group({ hasUnreadMention: true, mutedAt: '2026-11-18T09:30:00.000Z' }),
      }),
    );
    expect(container.querySelector('[data-testid="mention-badge"]')).not.toBeNull();
  });
});
