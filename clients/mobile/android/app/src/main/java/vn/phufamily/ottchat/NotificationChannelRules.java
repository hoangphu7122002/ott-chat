package vn.phufamily.ottchat;

import java.util.Arrays;
import java.util.List;

/**
 * The Android notification channels (docs/decisions.md D-193, FR-8.7), as plain Java so a JVM unit
 * test can hold them (no Android classes: importance is the platform's integer, copied here).
 *
 * The server names one of these ids in every FCM message (`android.notification.channel_id`,
 * `services/notification/internal/domain/push-message.ts` `AndroidChannel`) and Android 8+ drops a
 * notification sent to a channel that does not exist, so the two lists must agree: a web test reads
 * this file and holds them to it.
 *
 * **Importance cannot be raised after creation** (the person owns it from the first launch; an app
 * can only lower it, and only before the person has touched it), and neither can a channel's sound
 * or vibration. So the values below are chosen once:
 *
 *  - messages   HIGH     a person is talking to you: pop-up and sound.
 *  - mentions   HIGH     someone named you, in a group you may have muted: it must be seen.
 *  - social     DEFAULT  a friend request, being added to a group: sound, no pop-up. Worth knowing,
 *                        never urgent, and a pop-up for every friend request is how apps get muted.
 *  - reactions  LOW      someone tapped a heart: no sound, no pop-up, a line in the shade. Also off by
 *                        default on the server; a person who turns it on wants a quiet record.
 *  - calls      HIGH     reserved for phase C (FR-14); nothing is sent to it yet. A ringing call needs a
 *                        ringtone sound and its own vibration, which cannot be added to a channel that
 *                        exists: phase C creates `calls_ring` and leaves this one for missed-call lines.
 *
 * Channel ids are never renamed or reused for a different meaning: a changed id is a new channel and
 * the old one stays in the person's settings, empty.
 */
final class NotificationChannelRules {
    // android.app.NotificationManager.IMPORTANCE_*
    static final int IMPORTANCE_LOW = 2;
    static final int IMPORTANCE_DEFAULT = 3;
    static final int IMPORTANCE_HIGH = 4;

    static final class Channel {
        final String id;
        final int importance;

        Channel(String id, int importance) {
            this.id = id;
            this.importance = importance;
        }
    }

    static final List<Channel> ALL = Arrays.asList(
        new Channel("messages", IMPORTANCE_HIGH),
        new Channel("mentions", IMPORTANCE_HIGH),
        new Channel("social", IMPORTANCE_DEFAULT),
        new Channel("calls", IMPORTANCE_HIGH),
        new Channel("reactions", IMPORTANCE_LOW)
    );

    private NotificationChannelRules() {}

    static boolean isKnown(String id) {
        if (id == null) return false;
        for (Channel channel : ALL) {
            if (channel.id.equals(id)) return true;
        }
        return false;
    }
}
