package me.superfocus.clone;

import android.content.Context;
import android.content.SharedPreferences;
import java.util.Collections;
import java.util.HashSet;
import java.util.Set;
import org.json.JSONObject;

public final class BlockingStore {

    private static final String PREFS = "superfocus_native";

    private static final String KEY_ENABLED = "blocking_enabled";
    private static final String KEY_MODE = "blocking_mode";
    private static final String KEY_PACKAGES = "blocking_packages";
    private static final String KEY_FOCUS_ACTIVE = "focus_active";
    private static final String KEY_FOCUS_LABEL = "focus_label";
    private static final String KEY_FOCUS_GOAL_COLOR = "focus_goal_color";
    private static final String KEY_SESSION_STARTED_AT = "session_started_at";
    private static final String KEY_PAUSED = "paused";
    private static final String KEY_WIDGET_SNAPSHOT = "widget_snapshot";
    private static final String KEY_REMINDERS = "reminders_json";
    private static final String KEY_HIDE_DETAILS = "hide_details";
    private static final String KEY_REMINDER_IDS = "reminder_ids";
    private static final String KEY_SNOOZED_IDS = "snoozed_ids";
    private static final String KEY_ACTIVE_BLOCK_IDS = "active_block_ids";
    private static final String KEY_ACTIVE_BLOCK_IDS_KNOWN = "active_block_ids_known";
    private static final String KEY_REPORT_NOTIFICATION_IDS = "report_notification_ids";
    private static final String KEY_PENDING_INTENT = "pending_intent";
    private static final String KEY_PENDING_FOCUS_ACTION = "pending_focus_action";

    private BlockingStore() {}

    public static SharedPreferences prefs(Context context) {
        return context.getApplicationContext().getSharedPreferences(PREFS, Context.MODE_PRIVATE);
    }

    public static final class BlockingConfig {

        public final boolean enabled;
        public final String mode;
        public final Set<String> packages;
        public final boolean focusActive;
        public final String focusLabel;
        public final String focusGoalColor;
        public final long sessionStartedAt;
        public final boolean paused;

        BlockingConfig(
            boolean enabled,
            String mode,
            Set<String> packages,
            boolean focusActive,
            String focusLabel,
            String focusGoalColor,
            long sessionStartedAt,
            boolean paused
        ) {
            this.enabled = enabled;
            this.mode = mode;
            this.packages = packages;
            this.focusActive = focusActive;
            this.focusLabel = focusLabel;
            this.focusGoalColor = focusGoalColor;
            this.sessionStartedAt = sessionStartedAt;
            this.paused = paused;
        }

        public boolean isActive() {
            return enabled && focusActive && !paused;
        }

        public boolean shouldBlock(String packageName) {
            return isActive() && BlockingPolicy.isBlocked(packageName, enabled, mode, packages);
        }
    }

    public static void saveBlockingConfig(Context context, JSONObject options) {
        SharedPreferences.Editor editor = prefs(context).edit();
        editor.putBoolean(KEY_ENABLED, options.optBoolean("enabled", false));
        editor.putString(KEY_MODE, options.optString("mode", "block"));
        Set<String> packages = new HashSet<>();
        org.json.JSONArray array = options.optJSONArray("packages");
        if (array != null) {
            for (int index = 0; index < array.length(); index += 1) {
                String value = array.optString(index, null);
                if (value != null && !value.isEmpty()) packages.add(value);
            }
        }
        editor.putStringSet(KEY_PACKAGES, packages);
        editor.putBoolean(KEY_FOCUS_ACTIVE, options.optBoolean("focusActive", false));
        if (options.has("focusLabel") && !options.isNull("focusLabel")) {
            editor.putString(KEY_FOCUS_LABEL, options.optString("focusLabel", null));
        } else {
            editor.remove(KEY_FOCUS_LABEL);
        }
        if (options.has("focusGoalColor") && !options.isNull("focusGoalColor")) {
            editor.putString(KEY_FOCUS_GOAL_COLOR, options.optString("focusGoalColor", null));
        } else {
            editor.remove(KEY_FOCUS_GOAL_COLOR);
        }
        if (options.has("sessionStartedAt") && !options.isNull("sessionStartedAt")) {
            editor.putLong(KEY_SESSION_STARTED_AT, options.optLong("sessionStartedAt", 0L));
        } else {
            editor.remove(KEY_SESSION_STARTED_AT);
        }
        editor.putBoolean(KEY_PAUSED, options.optBoolean("paused", false));
        editor.apply();
    }

    public static BlockingConfig getBlockingConfig(Context context) {
        SharedPreferences prefs = prefs(context);
        Set<String> packages = prefs.getStringSet(KEY_PACKAGES, null);
        if (packages == null) packages = Collections.emptySet();
        return new BlockingConfig(
            prefs.getBoolean(KEY_ENABLED, false),
            prefs.getString(KEY_MODE, "block"),
            new HashSet<>(packages),
            prefs.getBoolean(KEY_FOCUS_ACTIVE, false),
            prefs.getString(KEY_FOCUS_LABEL, null),
            prefs.getString(KEY_FOCUS_GOAL_COLOR, null),
            prefs.getLong(KEY_SESSION_STARTED_AT, 0L),
            prefs.getBoolean(KEY_PAUSED, false)
        );
    }

    public static void setWidgetSnapshot(Context context, String json) {
        prefs(context).edit().putString(KEY_WIDGET_SNAPSHOT, json).apply();
    }

    public static String getWidgetSnapshot(Context context) {
        return prefs(context).getString(KEY_WIDGET_SNAPSHOT, null);
    }

    public static void setHideDetails(Context context, boolean hideDetails) {
        prefs(context).edit().putBoolean(KEY_HIDE_DETAILS, hideDetails).apply();
    }

    public static boolean getHideDetails(Context context) {
        return prefs(context).getBoolean(KEY_HIDE_DETAILS, true);
    }

    public static void setReminders(Context context, String json) {
        prefs(context).edit().putString(KEY_REMINDERS, json).apply();
    }

    public static String getReminders(Context context) {
        return prefs(context).getString(KEY_REMINDERS, null);
    }

    public static void setReminderIds(Context context, Set<String> ids) {
        prefs(context).edit().putStringSet(KEY_REMINDER_IDS, new HashSet<>(ids)).apply();
    }

    public static Set<String> getReminderIds(Context context) {
        Set<String> ids = prefs(context).getStringSet(KEY_REMINDER_IDS, null);
        return ids == null ? new HashSet<>() : new HashSet<>(ids);
    }

    public static void setSnoozedIds(Context context, Set<String> ids) {
        prefs(context).edit().putStringSet(KEY_SNOOZED_IDS, new HashSet<>(ids)).apply();
    }

    public static Set<String> getSnoozedIds(Context context) {
        Set<String> ids = prefs(context).getStringSet(KEY_SNOOZED_IDS, null);
        return ids == null ? new HashSet<>() : new HashSet<>(ids);
    }

    public static void setActiveBlockIds(Context context, Set<String> ids) {
        prefs(context)
            .edit()
            .putStringSet(KEY_ACTIVE_BLOCK_IDS, new HashSet<>(ids))
            .putBoolean(KEY_ACTIVE_BLOCK_IDS_KNOWN, true)
            .apply();
    }

    public static Set<String> getActiveBlockIds(Context context) {
        Set<String> ids = prefs(context).getStringSet(KEY_ACTIVE_BLOCK_IDS, null);
        return ids == null ? new HashSet<>() : new HashSet<>(ids);
    }

    public static boolean hasActiveBlockIds(Context context) {
        return prefs(context).getBoolean(KEY_ACTIVE_BLOCK_IDS_KNOWN, false);
    }

    public static void setReportNotificationIds(Context context, Set<String> ids) {
        prefs(context).edit().putStringSet(KEY_REPORT_NOTIFICATION_IDS, new HashSet<>(ids)).apply();
    }

    public static Set<String> getReportNotificationIds(Context context) {
        Set<String> ids = prefs(context).getStringSet(KEY_REPORT_NOTIFICATION_IDS, null);
        return ids == null ? new HashSet<>() : new HashSet<>(ids);
    }

    public static void setPendingIntent(Context context, JSONObject intent) {
        prefs(context).edit().putString(KEY_PENDING_INTENT, intent.toString()).apply();
    }

    public static JSONObject consumePendingIntent(Context context) {
        SharedPreferences prefs = prefs(context);
        String raw = prefs.getString(KEY_PENDING_INTENT, null);
        if (raw == null) return null;
        prefs.edit().remove(KEY_PENDING_INTENT).apply();
        try {
            return new JSONObject(raw);
        } catch (Exception exception) {
            return null;
        }
    }

    public static void setPendingFocusAction(Context context, String action) {
        prefs(context).edit().putString(KEY_PENDING_FOCUS_ACTION, action).apply();
    }

    public static String consumePendingFocusAction(Context context) {
        SharedPreferences prefs = prefs(context);
        String action = prefs.getString(KEY_PENDING_FOCUS_ACTION, null);
        if (action == null) return null;
        prefs.edit().remove(KEY_PENDING_FOCUS_ACTION).apply();
        return action;
    }
}
