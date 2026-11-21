import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { ANDROID_CHANNELS } from '@notification/domain/push-message.js';

/**
 * D-193 — the server names an Android channel in every FCM message and Android 8+ drops a
 * notification sent to a channel that does not exist. The channels are created in Java
 * (`NotificationChannelRules`), so this holds the two lists together: a channel added on one side
 * only fails here, not on a phone.
 */
const javaPath = new URL(
  '../../../../../clients/mobile/android/app/src/main/java/vn/phufamily/ottchat/NotificationChannelRules.java',
  import.meta.url,
);
const javaIds = [
  ...readFileSync(javaPath, 'utf8').matchAll(/new Channel\("([a-z]+)", IMPORTANCE_[A-Z]+\)/g),
].map((m) => m[1]);

describe('Android notification channels', () => {
  it('are the ones MainActivity creates', () => {
    expect([...javaIds].sort()).toEqual([...ANDROID_CHANNELS].sort());
  });

  it('are named in the manifest default (messages) and every channel has a name and description in both languages', () => {
    const res = (locale: string) =>
      readFileSync(
        new URL(
          `../../../../../clients/mobile/android/app/src/main/res/${locale}/strings.xml`,
          import.meta.url,
        ),
        'utf8',
      );
    for (const locale of ['values', 'values-vi']) {
      const xml = res(locale);
      for (const id of ANDROID_CHANNELS) {
        expect(xml, `${locale} ${id}`).toContain(`name="${id}_channel_name"`);
        expect(xml, `${locale} ${id}`).toContain(`name="${id}_channel_description"`);
      }
    }
  });
});
