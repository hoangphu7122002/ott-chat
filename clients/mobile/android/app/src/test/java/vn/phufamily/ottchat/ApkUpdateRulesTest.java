package vn.phufamily.ottchat;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

import java.security.MessageDigest;
import org.junit.Test;

public class ApkUpdateRulesTest {
    @Test
    public void acceptsThePublishedApkOnTheSiteOrigin() {
        assertTrue(ApkUpdateRules.isTrustedUrl("https://chat.phufamily.com/download/ott-chat-1.0.7.apk"));
        assertTrue(ApkUpdateRules.isTrustedUrl("https://chat.phufamily.com:443/download/ott-chat-1.0.7.apk"));
    }

    @Test
    public void refusesEverythingElse() {
        String[] bad = {
            null,
            "",
            "not a url",
            "http://chat.phufamily.com/download/ott-chat-1.0.7.apk",
            "https://evil.example/download/ott-chat-1.0.7.apk",
            "https://chat.phufamily.com.evil.example/download/ott-chat-1.0.7.apk",
            "https://chat.phufamily.com@evil.example/download/ott-chat-1.0.7.apk",
            "https://user:pw@chat.phufamily.com/download/ott-chat-1.0.7.apk",
            "https://chat.phufamily.com:8443/download/ott-chat-1.0.7.apk",
            "https://chat.phufamily.com/download/ott-chat-1.0.7.apk?x=1",
            "https://chat.phufamily.com/download/ott-chat-1.0.7.apk#x",
            "https://chat.phufamily.com/download/../evil.apk",
            "https://chat.phufamily.com/download/evil.apk",
            "https://chat.phufamily.com/other/ott-chat-1.0.7.apk",
            "https://chat.phufamily.com/download/ott-chat-1.0.7.zip",
            "file:///sdcard/ott-chat-1.0.7.apk",
        };
        for (String url : bad) {
            assertFalse(String.valueOf(url), ApkUpdateRules.isTrustedUrl(url));
        }
    }

    @Test
    public void validatesSha256Hex() {
        assertTrue(ApkUpdateRules.isSha256Hex("a".repeat(64)));
        assertTrue(ApkUpdateRules.isSha256Hex("A".repeat(64)));
        assertFalse(ApkUpdateRules.isSha256Hex("a".repeat(63)));
        assertFalse(ApkUpdateRules.isSha256Hex("g".repeat(64)));
        assertFalse(ApkUpdateRules.isSha256Hex(null));
    }

    @Test
    public void hexMatchesTheKnownDigestOfAbc() throws Exception {
        byte[] digest = MessageDigest.getInstance("SHA-256").digest("abc".getBytes("UTF-8"));
        assertEquals(
                "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad",
                ApkUpdateRules.toHex(digest));
    }
}
