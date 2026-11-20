import { describe, expect, it } from 'vitest';
import { parseSystemEventDto, type SystemEventDto } from '@chat/contract/api/system-event.js';

describe('parseSystemEventDto (D-121)', () => {
  const every: SystemEventDto[] = [
    { type: 'group_created', actorId: 'a', name: 'Book club' },
    { type: 'members_added', actorId: 'a', userIds: ['b', 'c'] },
    { type: 'member_removed', actorId: 'a', userId: 'b' },
    { type: 'member_left', actorId: 'b' },
    { type: 'member_joined', actorId: 'b' },
    { type: 'renamed', actorId: 'a', name: 'Film club' },
    { type: 'avatar_changed', actorId: 'a' },
    { type: 'owner_transferred', actorId: 'a', userId: 'b' },
    { type: 'message_pinned', actorId: 'a', messageId: 'm' },
    { type: 'message_unpinned', actorId: 'a' },
    {
      type: 'call_ended',
      actorId: 'a',
      callId: '0b9f0a56-6a0b-4a64-9a67-0a4b8f7c1e11',
      media: 'video',
      outcome: 'completed',
      durationSec: 192,
    },
  ];

  it.each(every)('reads back $type exactly as written', (event) => {
    expect(parseSystemEventDto(JSON.parse(JSON.stringify(event)))).toEqual(event);
  });

  it('is null for anything that is not one — a user message row has NULL here', () => {
    expect(parseSystemEventDto(null)).toBeNull();
    expect(parseSystemEventDto('renamed')).toBeNull();
    expect(parseSystemEventDto({ type: 'renamed', actorId: 'a' })).toBeNull();
    expect(parseSystemEventDto({ type: 'members_added', actorId: 'a', userIds: ['b', 7] })).toBeNull();
    expect(parseSystemEventDto({ type: 'exploded', actorId: 'a' })).toBeNull();
    expect(parseSystemEventDto({ type: 'member_left' })).toBeNull();
    expect(parseSystemEventDto({ type: 'message_pinned', actorId: 'a' })).toBeNull();
    expect(
      parseSystemEventDto({
        type: 'call_ended',
        actorId: 'a',
        callId: 'c',
        media: 'hologram',
        outcome: 'completed',
        durationSec: 1,
      }),
    ).toBeNull();
    expect(
      parseSystemEventDto({
        type: 'call_ended',
        actorId: 'a',
        callId: 'c',
        media: 'voice',
        outcome: 'completed',
        durationSec: -1,
      }),
    ).toBeNull();
  });
});
