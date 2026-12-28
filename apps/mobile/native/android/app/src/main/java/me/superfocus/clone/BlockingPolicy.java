package me.superfocus.clone;

import java.util.Arrays;
import java.util.Collections;
import java.util.HashSet;
import java.util.Set;

public final class BlockingPolicy {

    public static final String OWN_PACKAGE = "me.superfocus.clone";

    private static final Set<String> EXEMPT_PACKAGES = Collections.unmodifiableSet(
        new HashSet<>(
            Arrays.asList(
                OWN_PACKAGE,
                "com.android.systemui",
                "com.android.launcher",
                "com.android.launcher2",
                "com.android.launcher3",
                "com.google.android.apps.nexuslauncher",
                "com.android.inputmethod.latin",
                "com.google.android.inputmethod.latin",
                "com.android.dialer",
                "com.google.android.dialer",
                "com.android.server.telecom",
                "com.android.phone",
                "com.android.settings",
                "com.android.permissioncontroller",
                "com.google.android.permissioncontroller",
                "com.android.intentresolver",
                "com.android.documentsui"
            )
        )
    );

    private BlockingPolicy() {}

    public static boolean isExempt(String packageName) {
        if (packageName == null || packageName.isEmpty()) return true;
        if (EXEMPT_PACKAGES.contains(packageName)) return true;
        return packageName.startsWith("android") || packageName.startsWith("com.android.systemui");
    }

    public static boolean isBlocked(String packageName, boolean enabled, String mode, Set<String> packages) {
        if (!enabled || packageName == null || packageName.isEmpty()) return false;
        if (isExempt(packageName)) return false;
        boolean listed = packages != null && packages.contains(packageName);
        if ("allow".equals(mode)) {
            if (packages == null || packages.isEmpty()) return false;
            return !listed;
        }
        return listed;
    }
}
