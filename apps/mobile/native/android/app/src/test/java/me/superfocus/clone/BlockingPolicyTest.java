package me.superfocus.clone;

import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

import java.util.Arrays;
import java.util.Collections;
import java.util.HashSet;
import java.util.Set;
import org.junit.Test;

public class BlockingPolicyTest {

    private static Set<String> setOf(String... values) {
        return new HashSet<>(Arrays.asList(values));
    }

    @Test
    public void blocksListedAppsInBlockMode() {
        Set<String> packages = setOf("com.instagram.android", "com.google.android.youtube");
        assertTrue(BlockingPolicy.isBlocked("com.instagram.android", true, "block", packages));
        assertFalse(BlockingPolicy.isBlocked("com.spotify.music", true, "block", packages));
    }

    @Test
    public void blocksNothingWhenDisabled() {
        Set<String> packages = setOf("com.instagram.android");
        assertFalse(BlockingPolicy.isBlocked("com.instagram.android", false, "block", packages));
        assertFalse(BlockingPolicy.isBlocked("com.spotify.music", false, "allow", packages));
    }

    @Test
    public void allowModeBlocksEverythingNotListed() {
        Set<String> packages = setOf("com.spotify.music");
        assertTrue(BlockingPolicy.isBlocked("com.instagram.android", true, "allow", packages));
        assertFalse(BlockingPolicy.isBlocked("com.spotify.music", true, "allow", packages));
    }

    @Test
    public void allowModeWithEmptyListBlocksNothing() {
        assertFalse(BlockingPolicy.isBlocked("com.instagram.android", true, "allow", Collections.emptySet()));
        assertFalse(BlockingPolicy.isBlocked("com.instagram.android", true, "allow", null));
    }

    @Test
    public void exemptsOwnPackageSystemUiLauncherAndSettings() {
        Set<String> packages = setOf(
            BlockingPolicy.OWN_PACKAGE,
            "com.android.systemui",
            "com.google.android.apps.nexuslauncher",
            "com.android.settings",
            "com.android.dialer"
        );
        assertFalse(BlockingPolicy.isBlocked(BlockingPolicy.OWN_PACKAGE, true, "block", packages));
        assertFalse(BlockingPolicy.isBlocked("com.android.systemui", true, "block", packages));
        assertFalse(BlockingPolicy.isBlocked("com.google.android.apps.nexuslauncher", true, "block", packages));
        assertFalse(BlockingPolicy.isBlocked("com.android.settings", true, "block", packages));
        assertFalse(BlockingPolicy.isBlocked("com.android.dialer", true, "block", packages));
        assertFalse(BlockingPolicy.isBlocked("com.android.permissioncontroller", true, "block", setOf("com.android.permissioncontroller")));
        assertFalse(BlockingPolicy.isBlocked("com.android.intentresolver", true, "block", setOf("com.android.intentresolver")));
        assertFalse(BlockingPolicy.isBlocked("com.android.documentsui", true, "block", setOf("com.android.documentsui")));
        assertFalse(BlockingPolicy.isBlocked("android", true, "block", setOf("android")));
        assertFalse(BlockingPolicy.isBlocked("com.android.systemui.recents", true, "block", setOf("com.android.systemui.recents")));
    }

    @Test
    public void exemptAppsStayAvailableInAllowMode() {
        assertFalse(BlockingPolicy.isBlocked("com.android.settings", true, "allow", setOf("com.spotify.music")));
        assertFalse(BlockingPolicy.isBlocked(BlockingPolicy.OWN_PACKAGE, true, "allow", setOf("com.spotify.music")));
        assertTrue(BlockingPolicy.isBlocked("com.instagram.android", true, "allow", setOf("com.spotify.music")));
    }

    @Test
    public void handlesNullAndEmptyPackages() {
        assertFalse(BlockingPolicy.isBlocked(null, true, "block", setOf("com.instagram.android")));
        assertFalse(BlockingPolicy.isBlocked("", true, "block", setOf("com.instagram.android")));
        assertTrue(BlockingPolicy.isExempt(null));
        assertTrue(BlockingPolicy.isExempt(""));
    }
}
