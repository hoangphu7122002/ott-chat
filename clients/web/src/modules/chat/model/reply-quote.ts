import type { ReplyOriginalDto, ReplyToDto } from '@chat/contract/api/message';
import type { ChatMessage, SentMessage } from './types';

/** How much of a text original a quote shows. The server already caps at 140; this is the visual cap. */
export const QUOTE_PREVIEW_MAX_CHARS = 100;

/** What the quoted block says about the original — the UI maps each to a sentence in the reader's language. */
export type QuoteBody =
  | { readonly kind: 'text'; readonly text: string }
  | {
      readonly kind: 'media';
      readonly media: 'image' | 'video' | 'document' | 'audio';
      readonly durationMs?: number;
    }
  | { readonly kind: 'poll'; readonly text: string }
  | { readonly kind: 'retracted' }
  | { readonly kind: 'unavailable' };

/** Everything the quoted block needs, decided here so the component only draws it (FR-5.7). */
export interface QuoteView {
  readonly messageId: string;
  /** Where to jump; `null` when the original cannot be shown to this reader. */
  readonly seq: number | null;
  readonly senderId: string | null;
  /** `null` when identity has no name — the caller supplies the one fallback wording. */
  readonly senderName: string | null;
  readonly body: QuoteBody;
  /** Whether clicking can do anything. `false` exactly when `body` is `unavailable`. */
  readonly jumpable: boolean;
}

/** One line of whitespace, cut at `max` characters with an ellipsis. Counts code points, not UTF-16 units. */
export function clampPreview(text: string, max: number = QUOTE_PREVIEW_MAX_CHARS): string {
  const flat = text.replace(/\s+/g, ' ').trim();
  const points = Array.from(flat);
  return points.length > max ? `${points.slice(0, max).join('').trimEnd()}…` : flat;
}

const UNAVAILABLE = (messageId: string): QuoteView => ({
  messageId,
  seq: null,
  senderId: null,
  senderName: null,
  body: { kind: 'unavailable' },
  jumpable: false,
});

function bodyOf(
  kind: ReplyOriginalDto['kind'],
  preview: string,
  retracted: boolean,
  durationMs?: number,
): QuoteBody {
  if (retracted) return { kind: 'retracted' };
  if (kind === 'image' || kind === 'video' || kind === 'document') return { kind: 'media', media: kind };
  // FR-5.14: a voice message. The server snapshot carries `durationMs` for a live voice original, and a
  // loaded original has `media.durationMs`; the quote then reads "Voice message · 0:34".
  if (kind === 'audio') {
    return durationMs === undefined
      ? { kind: 'media', media: 'audio' }
      : { kind: 'media', media: 'audio', durationMs };
  }
  // FR-5.17: a poll quotes as "Poll: <question>" (the server's preview is the question).
  if (kind === 'poll') {
    const question = clampPreview(preview);
    return question === '' ? { kind: 'unavailable' } : { kind: 'poll', text: question };
  }
  // A system line is never a reply target (the server refuses it); if one
  // arrives anyway it is shown as unavailable rather than as text.
  if (kind === 'system') return { kind: 'unavailable' };
  const text = clampPreview(preview);
  // An empty text preview has nothing to quote; say so rather than draw a blank.
  return text === '' ? { kind: 'unavailable' } : { kind: 'text', text };
}

function fromOriginal(messageId: string, original: ReplyOriginalDto): QuoteView {
  const body = bodyOf(original.kind, original.preview, original.retracted, original.durationMs);
  return {
    messageId,
    seq: original.seq,
    senderId: original.senderId,
    senderName: original.senderDisplayName,
    body,
    jumpable: body.kind !== 'unavailable',
  };
}

/**
 * The quoted block of a reply, from the pointer the reply carries and the
 * messages the thread already holds.
 *
 * **A loaded original wins over the snapshot.** The snapshot (`replyTo.original`)
 * is what the server saw when it last read the reply, and a retraction since
 * then changes only the original: when the original is on screen, quoting it
 * live means the quote says "retracted" the moment the original does, with no
 * refetch. The snapshot exists for the case the original is not loaded — a
 * thousand messages up — which is what makes the quote render on first paint
 * whatever page of history it is on.
 *
 * With neither, the quote is `unavailable` (pre-join content a reader may not
 * see, or an original that is gone) and is not clickable.
 *
 * Pure: no store, no locale, no DOM. Wording is the caller's.
 */
export function buildQuote(
  target: Pick<ReplyToDto, 'messageId'> & { readonly original: ReplyOriginalDto | null },
  loaded: readonly ChatMessage[],
): QuoteView {
  const live = loaded.find((message) => message.status === 'sent' && message.id === target.messageId);
  if (live !== undefined && live.status === 'sent') {
    if (live.kind === 'system') return UNAVAILABLE(target.messageId);
    const retracted = live.retractedAt !== undefined;
    const body = bodyOf(live.kind, live.body, retracted, live.media?.durationMs);
    return {
      messageId: target.messageId,
      seq: live.seq,
      senderId: live.senderId,
      senderName: live.senderDisplayName,
      body,
      jumpable: body.kind !== 'unavailable',
    };
  }
  if (target.original !== null) return fromOriginal(target.messageId, target.original);
  return UNAVAILABLE(target.messageId);
}

/** The pointer a composer's reply draft puts on an outgoing message: nothing resolved yet, the thread does that. */
export const pointerTo = (messageId: string): ReplyToDto => ({ messageId, original: null });

/**
 * Whether the Reply action is offered on this message: it has to exist on the
 * server (`sent`, so it has an id), be something a person said (not a system
 * line), and not be retracted — a withdrawn message has nothing left to answer.
 */
export const canReplyTo = (message: ChatMessage): message is SentMessage =>
  message.status === 'sent' && message.kind !== 'system' && message.retractedAt === undefined;
