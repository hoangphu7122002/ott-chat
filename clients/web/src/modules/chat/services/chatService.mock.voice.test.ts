import { describe, expect, it } from 'vitest';
import { createMockChatService } from './chatService.mock';

/**
 * The mock accepts a voice message like the real service does, so a screen can
 * be built and tried against it: the `media` block is kept, an `audio` upload
 * gets a key whose view URL plays, and nothing else changes.
 */
describe('the mock chat service and voice messages', () => {
  const media = {
    key: 'uploads/me/voice',
    contentType: 'audio/webm',
    sizeBytes: 900,
    durationMs: 2500,
    peaks: new Array<number>(48).fill(50),
  };

  it('stores the media block of an audio message, with an empty body', async () => {
    const service = createMockChatService('me');
    const sent = await service.sendMessage('seed-direct-1', {
      kind: 'audio',
      body: '',
      clientMsgId: 'voice-1',
      media,
    });
    expect(sent.ok && sent.value).toMatchObject({ kind: 'audio', body: '', media });

    const page = await service.getMessages('seed-direct-1', null, 50);
    expect(page.ok && page.value.items.find((m) => m.clientMsgId === 'voice-1')?.media).toEqual(media);
  });

  it('resending the same clientMsgId returns the same message (FR-3.8)', async () => {
    const service = createMockChatService('me');
    const request = { kind: 'audio' as const, body: '', clientMsgId: 'voice-2', media };
    const first = await service.sendMessage('seed-direct-1', request);
    const second = await service.sendMessage('seed-direct-1', request);
    expect(first.ok && second.ok && first.value.id === second.value.id).toBe(true);
  });

  it('hands out an upload URL for audio, and the view URL of that key is playable audio', async () => {
    const service = createMockChatService('me');
    const upload = await service.getMediaUploadUrl('seed-direct-1', {
      contentType: 'audio/webm',
      sizeBytes: 900,
      durationMs: 2500,
    });
    expect(upload.ok).toBe(true);
    if (!upload.ok) return;
    const view = await service.getMediaViewUrl('seed-direct-1', upload.value.key);
    expect(view.ok && view.value.url).toMatch(/^data:audio\/wav;base64,/);
  });

  it('keeps the unplayable mock URL for every other kind', async () => {
    const service = createMockChatService('me');
    const upload = await service.getMediaUploadUrl('seed-direct-1', {
      contentType: 'image/png',
      sizeBytes: 10,
    });
    if (!upload.ok) throw new Error('no upload url');
    const view = await service.getMediaViewUrl('seed-direct-1', upload.value.key);
    expect(view.ok && view.value.url).toMatch(/^mock:\/\/view\//);
  });
});
