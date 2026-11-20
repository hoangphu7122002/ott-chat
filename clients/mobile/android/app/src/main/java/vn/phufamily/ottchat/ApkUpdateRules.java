package vn.phufamily.ottchat;

import java.net.URI;
import java.net.URISyntaxException;
import java.util.regex.Pattern;

/**
 * What the in-app updater accepts, as plain Java so a JVM unit test can hold it (no Android
 * classes). Mirrors `isTrustedApkUrl` in clients/web/src/modules/download/model/appUpdate.ts: the
 * web checks first, the plugin checks again because it is the one that touches the network and
 * the installer (docs/decisions.md D-186).
 */
final class ApkUpdateRules {
    static final String ALLOWED_HOST = "chat.phufamily.com";
    private static final Pattern APK_PATH = Pattern.compile("^/download/ott-chat-[0-9A-Za-z.-]+\\.apk$");
    private static final Pattern SHA256_HEX = Pattern.compile("^[0-9a-fA-F]{64}$");

    private ApkUpdateRules() {}

    /** HTTPS, the site's own host on the default port, a published APK name; no credentials, query or fragment. */
    static boolean isTrustedUrl(String raw) {
        if (raw == null) return false;
        try {
            URI uri = new URI(raw);
            return "https".equals(uri.getScheme())
                    && ALLOWED_HOST.equalsIgnoreCase(uri.getHost())
                    && (uri.getPort() == -1 || uri.getPort() == 443)
                    && uri.getRawUserInfo() == null
                    && uri.getRawQuery() == null
                    && uri.getRawFragment() == null
                    && uri.getRawPath() != null
                    && APK_PATH.matcher(uri.getRawPath()).matches();
        } catch (URISyntaxException e) {
            return false;
        }
    }

    static boolean isSha256Hex(String value) {
        return value != null && SHA256_HEX.matcher(value).matches();
    }

    static String toHex(byte[] bytes) {
        StringBuilder out = new StringBuilder(bytes.length * 2);
        for (byte b : bytes) {
            out.append(Character.forDigit((b >> 4) & 0xF, 16)).append(Character.forDigit(b & 0xF, 16));
        }
        return out.toString();
    }
}
