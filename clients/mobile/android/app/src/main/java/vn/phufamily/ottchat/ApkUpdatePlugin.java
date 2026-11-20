package vn.phufamily.ottchat;

import android.content.ActivityNotFoundException;
import android.content.Context;
import android.content.Intent;
import android.net.Uri;
import android.os.Build;
import android.provider.Settings;
import androidx.core.content.FileProvider;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.atomic.AtomicBoolean;

/**
 * In-app update for the sideloaded APK (docs/decisions.md D-186). The web layer finds a newer
 * versionCode in /download/version.json and calls {@link #downloadAndInstall}; this plugin:
 *
 *  1. refuses any URL that is not https://chat.phufamily.com/download/ott-chat-*.apk;
 *  2. downloads it to the app cache, no redirects followed, hashing as it streams;
 *  3. deletes it and rejects SHA256_MISMATCH unless the digest equals the published one;
 *  4. hands the file to Android's package installer through the FileProvider.
 *
 * Android always asks the person to confirm the install, and refuses it unless this app was
 * allowed to "install unknown apps" ({@link #canRequestInstall}, {@link #openInstallSettings}).
 * Replacing the app works only because every release is signed with the same key
 * (docs/ops/android-apk-download.md); Android enforces that, not this code.
 *
 * Rejection codes: INSTALL_PERMISSION, UNTRUSTED_URL, BAD_ARGUMENT, BUSY, NETWORK, STORAGE,
 * SHA256_MISMATCH, INSTALL_FAILED.
 */
@CapacitorPlugin(name = "ApkUpdate")
public class ApkUpdatePlugin extends Plugin {
    private static final String APK_DIR = "apk-update";
    private static final String APK_NAME = "ott-chat-update.apk";
    private static final String APK_MIME = "application/vnd.android.package-archive";
    private static final long MAX_BYTES = 300L * 1024 * 1024;
    private static final long PROGRESS_INTERVAL_MS = 250;

    private final AtomicBoolean busy = new AtomicBoolean(false);
    private final ExecutorService executor = Executors.newSingleThreadExecutor();

    private boolean installAllowed() {
        // Before Android 8 the permission is a global "unknown sources" switch, not per app.
        return Build.VERSION.SDK_INT < Build.VERSION_CODES.O
                || getContext().getPackageManager().canRequestPackageInstalls();
    }

    @PluginMethod
    public void canRequestInstall(PluginCall call) {
        JSObject result = new JSObject();
        result.put("granted", installAllowed());
        call.resolve(result);
    }

    /** Opens this app's own "Install unknown apps" screen. */
    @PluginMethod
    public void openInstallSettings(PluginCall call) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) {
            call.resolve();
            return;
        }
        Intent intent = new Intent(
                Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,
                Uri.parse("package:" + getContext().getPackageName()));
        intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
        try {
            getContext().startActivity(intent);
            call.resolve();
        } catch (ActivityNotFoundException e) {
            call.reject("No settings screen for installing apps", "INSTALL_FAILED");
        }
    }

    @PluginMethod
    public void downloadAndInstall(PluginCall call) {
        final String url = call.getString("url");
        final String sha256 = call.getString("sha256");
        final Long sizeHint = call.getLong("sizeBytes", 0L);
        if (!ApkUpdateRules.isTrustedUrl(url)) {
            call.reject("Only https://" + ApkUpdateRules.ALLOWED_HOST + "/download/ott-chat-*.apk is accepted", "UNTRUSTED_URL");
            return;
        }
        if (!ApkUpdateRules.isSha256Hex(sha256)) {
            call.reject("sha256 must be 64 hex characters", "BAD_ARGUMENT");
            return;
        }
        if (!installAllowed()) {
            call.reject("This app is not allowed to install apps yet", "INSTALL_PERMISSION");
            return;
        }
        if (!busy.compareAndSet(false, true)) {
            call.reject("An update is already downloading", "BUSY");
            return;
        }
        final long expectedTotal = sizeHint == null ? 0L : sizeHint;
        executor.execute(() -> {
            try {
                run(call, url, sha256.toLowerCase(java.util.Locale.ROOT), expectedTotal);
            } finally {
                busy.set(false);
            }
        });
    }

    private void run(PluginCall call, String url, String expectedSha, long expectedTotal) {
        File dir = new File(getContext().getCacheDir(), APK_DIR);
        File apk = new File(dir, APK_NAME);
        HttpURLConnection connection = null;
        try {
            deleteContents(dir);
            if (!dir.isDirectory() && !dir.mkdirs()) {
                call.reject("Could not create the update folder", "STORAGE");
                return;
            }
            MessageDigest digest = MessageDigest.getInstance("SHA-256");
            connection = (HttpURLConnection) new URL(url).openConnection();
            // A redirect could leave the site's origin after the URL was checked: refuse it.
            connection.setInstanceFollowRedirects(false);
            connection.setConnectTimeout(10_000);
            connection.setReadTimeout(30_000);
            connection.setRequestProperty("Accept-Encoding", "identity");
            int status = connection.getResponseCode();
            if (status != HttpURLConnection.HTTP_OK) {
                call.reject("HTTP " + status, "NETWORK");
                return;
            }
            long total = connection.getContentLengthLong();
            if (total <= 0) total = expectedTotal;
            if (total > MAX_BYTES) {
                call.reject("The update is larger than expected", "NETWORK");
                return;
            }
            if (total > 0 && dir.getUsableSpace() < total + (8L * 1024 * 1024)) {
                call.reject("Not enough free space", "STORAGE");
                return;
            }
            long received = 0;
            long lastEmit = 0;
            byte[] buffer = new byte[64 * 1024];
            try (InputStream in = connection.getInputStream(); OutputStream out = new FileOutputStream(apk)) {
                int read;
                while ((read = in.read(buffer)) != -1) {
                    received += read;
                    if (received > MAX_BYTES) {
                        apk.delete();
                        call.reject("The update is larger than expected", "NETWORK");
                        return;
                    }
                    digest.update(buffer, 0, read);
                    out.write(buffer, 0, read);
                    long now = System.currentTimeMillis();
                    if (now - lastEmit >= PROGRESS_INTERVAL_MS) {
                        lastEmit = now;
                        emitProgress(received, total);
                    }
                }
            }
            emitProgress(received, total > 0 ? total : received);
            if (!ApkUpdateRules.toHex(digest.digest()).equals(expectedSha)) {
                apk.delete();
                call.reject("The downloaded file does not match the published SHA-256", "SHA256_MISMATCH");
                return;
            }
            install(call, apk);
        } catch (IOException e) {
            apk.delete();
            call.reject(e.getMessage() == null ? "Download failed" : e.getMessage(), "NETWORK");
        } catch (NoSuchAlgorithmException e) {
            call.reject("SHA-256 is unavailable", "INSTALL_FAILED");
        } finally {
            if (connection != null) connection.disconnect();
        }
    }

    private void emitProgress(long received, long total) {
        JSObject event = new JSObject();
        event.put("received", received);
        event.put("total", total);
        notifyListeners("downloadProgress", event);
    }

    private void install(PluginCall call, File apk) {
        Context context = getContext();
        Uri uri = FileProvider.getUriForFile(context, context.getPackageName() + ".fileprovider", apk);
        Intent intent = new Intent(Intent.ACTION_VIEW);
        intent.setDataAndType(uri, APK_MIME);
        intent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_ACTIVITY_NEW_TASK);
        try {
            context.startActivity(intent);
            JSObject result = new JSObject();
            result.put("started", true);
            call.resolve(result);
        } catch (ActivityNotFoundException e) {
            call.reject("No package installer found", "INSTALL_FAILED");
        }
    }

    private static void deleteContents(File dir) {
        File[] files = dir.listFiles();
        if (files == null) return;
        for (File file : files) file.delete();
    }

    @Override
    protected void handleOnDestroy() {
        executor.shutdownNow();
        super.handleOnDestroy();
    }
}
