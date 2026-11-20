package vn.phufamily.ottchat;

import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.os.Build;
import android.os.Bundle;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    /**
     * The one channel new-message pushes arrive on (D-189). The server names it in every FCM
     * message (`android.notification.channel_id`) and the manifest names it as the default, so it must
     * exist before the first push is shown: Android 8+ drops a notification sent to a missing channel.
     * Created here, at every launch (creating an existing channel is a no-op, and a user's own
     * changes to it are kept), not from the web layer: a push can arrive while the web layer is not running.
     */
    static final String MESSAGES_CHANNEL_ID = "messages";

    @Override
    public void onCreate(Bundle savedInstanceState) {
        // In-repo plugin (not an npm package, so `cap sync` does not register it). Before super.
        registerPlugin(ApkUpdatePlugin.class);
        createMessagesChannel();
        super.onCreate(savedInstanceState);
    }

    private void createMessagesChannel() {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return;
        NotificationManager manager = getSystemService(NotificationManager.class);
        if (manager == null) return;
        NotificationChannel channel = new NotificationChannel(
            MESSAGES_CHANNEL_ID,
            getString(R.string.messages_channel_name),
            NotificationManager.IMPORTANCE_HIGH
        );
        channel.setDescription(getString(R.string.messages_channel_description));
        manager.createNotificationChannel(channel);
    }
}
