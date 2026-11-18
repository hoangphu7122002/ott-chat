import type { MentionDto } from '@chat/contract/api/message';
import { segmentBody } from '@web/modules/chat/model/mentions';

/**
 * The text of a message, with each @mention drawn as a highlighted name
 * (FR-5.13). The ranges are the ones the sender picked and the server stored
 * (`segmentBody` cuts the body at them and drops any that do not hold up), so a
 * name is highlighted because the sender mentioned that person — not because the
 * text happens to contain the same letters.
 *
 * The highlight is a wash **and** a heavier weight, so it never rests on colour
 * alone; the two token pairs (`mention-self-*`, `mention-other-*`) are checked
 * for contrast in both themes. A mention of the reader gets a ring on top, which
 * is what lets them find the line addressed to them in a long thread.
 *
 * Renders only the words: the paragraph, its wrapping and its emoji sizing stay
 * the bubble's.
 */
export function MessageBody({
  body,
  mentions,
  isMine,
  selfId,
}: {
  readonly body: string;
  readonly mentions: readonly MentionDto[] | undefined;
  readonly isMine: boolean;
  readonly selfId: string | null;
}) {
  const segments = segmentBody(body, mentions);
  // The common case — nobody mentioned — is one plain string, exactly what the bubble drew before.
  if (segments.length === 1 && segments[0]?.kind === 'text') return <>{body}</>;

  const wash = isMine
    ? 'bg-mention-self-bg text-mention-self-text'
    : 'bg-mention-other-bg text-mention-other-text';

  return (
    <>
      {segments.map((segment, index) =>
        segment.kind === 'text' ? (
          <span key={index}>{segment.text}</span>
        ) : (
          <span
            key={index}
            data-mention={segment.userId}
            className={`rounded-sm px-0.5 font-semibold ${wash} ${
              segment.userId === selfId ? 'ring-1 ring-accent' : ''
            }`}
          >
            {segment.text}
          </span>
        ),
      )}
    </>
  );
}
