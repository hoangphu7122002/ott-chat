package vn.phufamily.ottchat;

import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.content.ActivityNotFoundException;
import android.content.Context;
import android.content.Intent;
import android.os.Build;
import android.provider.Settings;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

/**
 * The notification channels of the Android shell (docs/decisions.md D-193, FR-8.7).
 *
 * {@link #createAll} runs at every launch from {@link MainActivity#onCreate}, not from the web layer:
 * a push can arrive while the web layer is not running, and Android 8+ drops a notification sent to a
 * channel that does not exist. Creating a channel that exists is a no-op and keeps the person's own
 * changes to it. What each channel is, and why its importance is what it is, is in
 * {@link NotificationChannelRules}.
 *
 * The one plugin method, {@link #openSettings}, opens Android's own screen for a channel (or, with no
 * channel, for the app's notifications): sound, pop-up and badge per kind of notification are the
 * person's to set there, and the web Settings row only points at them.
 */
@CapacitorPlugin(name = "NotificationChannels")
public class NotificationChannelsPlugin extends Plugin {
    static void createAll(Context context) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return;
        NotificationManager manager = context.getSystemService(NotificationManager.class);
        if (manager == null) return;
        for (NotificationChannelRules.Channel spec : NotificationChannelRules.ALL) {
            NotificationChannel channel = new NotificationChannel(
                spec.id,
                context.getString(nameOf(spec.id)),
                spec.importance
            );
            channel.setDescription(context.getString(descriptionOf(spec.id)));
            manager.createNotificationChannel(channel);
        }
    }

    private static int nameOf(String id) {
        switch (id) {
            case "mentions": return R.string.mentions_channel_name;
            case "social": return R.string.social_channel_name;
            case "calls": return R.string.calls_channel_name;
            case "reactions": return R.string.reactions_channel_name;
            default: return R.string.messages_channel_name;
        }
    }

    private static int descriptionOf(String id) {
        switch (id) {
            case "mentions": return R.string.mentions_channel_description;
            case "social": return R.string.social_channel_description;
            case "calls": return R.string.calls_channel_description;
            case "reactions": return R.string.reactions_channel_description;
            default: return R.string.messages_channel_description;
        }
    }

    /**
     * Opens the settings screen of one channel, `{ channelId }` (one of {@link NotificationChannelRules}),
     * or of the whole app's notifications when no channel is named. Before Android 8 there are no
     * channels, so it is always the app's page.
     */
    @PluginMethod
    public void openSettings(PluginCall call) {
        String channelId = call.getString("channelId");
        if (channelId != null && !NotificationChannelRules.isKnown(channelId)) {
            call.reject("Unknown notification channel", "BAD_ARGUMENT");
            return;
        }
        String pkg = getContext().getPackageName();
        Intent intent;
        if (channelId != null && Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            intent = new Intent(Settings.ACTION_CHANNEL_NOTIFICATION_SETTINGS)
                .putExtra(Settings.EXTRA_APP_PACKAGE, pkg)
                .putExtra(Settings.EXTRA_CHANNEL_ID, channelId);
        } else {
            intent = new Intent(Settings.ACTION_APP_NOTIFICATION_SETTINGS)
                .putExtra(Settings.EXTRA_APP_PACKAGE, pkg);
        }
        intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
        try {
            getContext().startActivity(intent);
            call.resolve();
        } catch (ActivityNotFoundException e) {
            call.reject("No notification settings screen", "SETTINGS_UNAVAILABLE");
        }
    }
}
