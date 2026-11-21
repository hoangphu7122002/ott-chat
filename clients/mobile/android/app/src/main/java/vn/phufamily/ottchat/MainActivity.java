package vn.phufamily.ottchat;

import android.os.Bundle;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    @Override
    public void onCreate(Bundle savedInstanceState) {
        // In-repo plugins (not npm packages, so `cap sync` does not register them). Before super.
        registerPlugin(ApkUpdatePlugin.class);
        registerPlugin(NotificationChannelsPlugin.class);
        // D-189, D-193: the channels pushes arrive on (messages, mentions, social, calls, reactions).
        // The server names one in every FCM message and the manifest names `messages` as the default, so
        // they must exist before the first push is shown: Android 8+ drops a notification sent to a
        // missing channel. Created here, at every launch (creating an existing channel is a no-op, and
        // a user's own changes to it are kept), not from the web layer: a push can arrive while the
        // web layer is not running.
        NotificationChannelsPlugin.createAll(this);
        super.onCreate(savedInstanceState);
    }
}
