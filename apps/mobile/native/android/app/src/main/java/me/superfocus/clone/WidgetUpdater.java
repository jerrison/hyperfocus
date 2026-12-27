package me.superfocus.clone;

import android.app.PendingIntent;
import android.appwidget.AppWidgetManager;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.net.Uri;
import android.view.View;
import android.widget.RemoteViews;
import org.json.JSONArray;
import org.json.JSONObject;

public final class WidgetUpdater {

    private WidgetUpdater() {}

    public static void updateAll(Context context, String snapshotJson) {
        if (snapshotJson == null || snapshotJson.isEmpty()) return;
        JSONObject snapshot;
        try {
            snapshot = new JSONObject(snapshotJson);
        } catch (Exception exception) {
            return;
        }
        AppWidgetManager manager = AppWidgetManager.getInstance(context);
        if (manager == null) return;
        updateSchedule(context, manager, snapshot);
        updateProgress(context, manager, snapshot);
        updateHabit(context, manager, snapshot);
        updateHabitGrid(context, manager, snapshot);
    }

    private static int[] ids(Context context, AppWidgetManager manager, Class<?> provider) {
        return manager.getAppWidgetIds(new ComponentName(context, provider));
    }

    private static PendingIntent openUri(Context context, String uri, int requestCode) {
        Intent intent = new Intent(Intent.ACTION_VIEW, Uri.parse(uri));
        intent.setClass(context, MainActivity.class);
        intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_CLEAR_TOP);
        return PendingIntent.getActivity(context, requestCode, intent, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
    }

    private static String formatMinutes(int minutes) {
        int rounded = Math.max(0, minutes);
        int hours = rounded / 60;
        int mins = rounded % 60;
        if (hours == 0) return mins + "m";
        if (mins == 0) return hours + "h";
        return hours + "h " + mins + "m";
    }

    private static void updateSchedule(Context context, AppWidgetManager manager, JSONObject snapshot) {
        int[] ids = ids(context, manager, ScheduleWidgetProvider.class);
        if (ids.length == 0) return;
        if (!snapshot.optBoolean("enabled", true)) {
            for (int id : ids) {
                RemoteViews views = new RemoteViews(context.getPackageName(), R.layout.widget_schedule);
                views.setTextViewText(R.id.widget_schedule_next_title, context.getString(R.string.widget_disabled_title));
                views.setTextViewText(R.id.widget_schedule_next_time, context.getString(R.string.widget_disabled_body));
                views.setTextViewText(R.id.widget_schedule_list, "");
                views.setOnClickPendingIntent(R.id.widget_schedule_root, openUri(context, "superfocus://settings", 4100 + id));
                manager.updateAppWidget(id, views);
            }
            return;
        }
        JSONObject schedule = snapshot.optJSONObject("schedule");
        JSONObject next = schedule != null ? schedule.optJSONObject("next") : null;
        JSONArray items = schedule != null ? schedule.optJSONArray("items") : null;
        String nextTitle = next != null ? next.optString("title", "Nothing scheduled") : "Nothing scheduled";
        String nextTime = next != null ? next.optString("timeLabel", "") : "Open space";
        StringBuilder list = new StringBuilder();
        if (items != null) {
            int shown = 0;
            for (int index = 0; index < items.length() && shown < 3; index += 1) {
                JSONObject item = items.optJSONObject(index);
                if (item == null) continue;
                if (shown > 0) list.append("\n");
                list.append(item.optString("timeLabel", "")).append("  ").append(item.optString("title", ""));
                shown += 1;
            }
        }
        if (list.length() == 0) list.append("No blocks today");
        for (int id : ids) {
            RemoteViews views = new RemoteViews(context.getPackageName(), R.layout.widget_schedule);
            views.setTextViewText(R.id.widget_schedule_next_title, nextTitle);
            views.setTextViewText(R.id.widget_schedule_next_time, nextTime);
            views.setTextViewText(R.id.widget_schedule_list, list.toString());
            views.setOnClickPendingIntent(R.id.widget_schedule_root, openUri(context, "superfocus://calendar", 4100 + id));
            manager.updateAppWidget(id, views);
        }
    }

    private static void updateProgress(Context context, AppWidgetManager manager, JSONObject snapshot) {
        int[] ids = ids(context, manager, ProgressWidgetProvider.class);
        if (ids.length == 0) return;
        if (!snapshot.optBoolean("enabled", true)) {
            for (int id : ids) {
                RemoteViews views = new RemoteViews(context.getPackageName(), R.layout.widget_progress);
                views.setTextViewText(R.id.widget_progress_score, "—");
                views.setTextViewText(R.id.widget_progress_detail, context.getString(R.string.widget_disabled_title));
                views.setTextViewText(R.id.widget_progress_habits, context.getString(R.string.widget_disabled_body));
                views.setOnClickPendingIntent(R.id.widget_progress_root, openUri(context, "superfocus://settings", 4200 + id));
                manager.updateAppWidget(id, views);
            }
            return;
        }
        JSONObject progress = snapshot.optJSONObject("progress");
        int score = progress != null ? progress.optInt("focusScore", 0) : 0;
        int focusedMinutes = progress != null ? progress.optInt("focusedMinutes", 0) : 0;
        int completedBlocks = progress != null ? progress.optInt("completedBlocks", 0) : 0;
        int totalBlocks = progress != null ? progress.optInt("totalBlocks", 0) : 0;
        int habitsDone = progress != null ? progress.optInt("habitsDone", 0) : 0;
        int habitsTotal = progress != null ? progress.optInt("habitsTotal", 0) : 0;
        String detail = formatMinutes(focusedMinutes) + " focused · " + completedBlocks + "/" + totalBlocks + " blocks";
        String habits = habitsTotal > 0 ? "Habits " + habitsDone + "/" + habitsTotal : "No habits yet";
        for (int id : ids) {
            RemoteViews views = new RemoteViews(context.getPackageName(), R.layout.widget_progress);
            views.setTextViewText(R.id.widget_progress_score, score + "%");
            views.setTextViewText(R.id.widget_progress_detail, detail);
            views.setTextViewText(R.id.widget_progress_habits, habits);
            views.setOnClickPendingIntent(R.id.widget_progress_root, openUri(context, "superfocus://stats", 4200 + id));
            manager.updateAppWidget(id, views);
        }
    }

    private static void updateHabit(Context context, AppWidgetManager manager, JSONObject snapshot) {
        int[] ids = ids(context, manager, HabitWidgetProvider.class);
        if (ids.length == 0) return;
        if (!snapshot.optBoolean("enabled", true)) {
            int[] rowIds = new int[] { R.id.widget_habit_row_1, R.id.widget_habit_row_2, R.id.widget_habit_row_3 };
            for (int id : ids) {
                RemoteViews views = new RemoteViews(context.getPackageName(), R.layout.widget_habit);
                views.setOnClickPendingIntent(R.id.widget_habit_root, openUri(context, "superfocus://settings", 4300 + id));
                for (int rowId : rowIds) views.setViewVisibility(rowId, View.GONE);
                views.setViewVisibility(R.id.widget_habit_empty, View.VISIBLE);
                views.setTextViewText(R.id.widget_habit_empty, context.getString(R.string.widget_disabled_title));
                manager.updateAppWidget(id, views);
            }
            return;
        }
        JSONArray habits = snapshot.optJSONArray("habits");
        int[] rowIds = new int[] { R.id.widget_habit_row_1, R.id.widget_habit_row_2, R.id.widget_habit_row_3 };
        for (int id : ids) {
            RemoteViews views = new RemoteViews(context.getPackageName(), R.layout.widget_habit);
            views.setOnClickPendingIntent(R.id.widget_habit_root, openUri(context, "superfocus://tasks", 4300 + id));
            for (int row = 0; row < rowIds.length; row += 1) {
                JSONObject habit = habits != null && row < habits.length() ? habits.optJSONObject(row) : null;
                if (habit == null) {
                    views.setViewVisibility(rowIds[row], View.GONE);
                    continue;
                }
                views.setViewVisibility(rowIds[row], View.VISIBLE);
                String habitId = habit.optString("id", "");
                boolean done = habit.optBoolean("completedToday", false);
                int streak = habit.optInt("streak", 0);
                String title = habit.optString("title", "Habit");
                String text = (done ? "✓ " : "○ ") + title + (streak > 0 ? " · " + streak + "d" : "");
                views.setTextViewText(rowIds[row], text);
                views.setOnClickPendingIntent(rowIds[row], openUri(context, "superfocus://habit/" + Uri.encode(habitId), 4310 + id * 4 + row));
            }
            if (habits == null || habits.length() == 0) {
                views.setViewVisibility(R.id.widget_habit_empty, View.VISIBLE);
            } else {
                views.setViewVisibility(R.id.widget_habit_empty, View.GONE);
            }
            manager.updateAppWidget(id, views);
        }
    }

    private static void updateHabitGrid(Context context, AppWidgetManager manager, JSONObject snapshot) {
        int[] ids = ids(context, manager, HabitGridWidgetProvider.class);
        if (ids.length == 0) return;
        if (!snapshot.optBoolean("enabled", true)) {
            for (int id : ids) {
                RemoteViews views = new RemoteViews(context.getPackageName(), R.layout.widget_habit_grid);
                views.setTextViewText(R.id.widget_habit_grid_text, context.getString(R.string.widget_disabled_title));
                views.setOnClickPendingIntent(R.id.widget_habit_grid_root, openUri(context, "superfocus://settings", 4400 + id));
                manager.updateAppWidget(id, views);
            }
            return;
        }
        JSONObject grid = snapshot.optJSONObject("habitGrid");
        JSONArray habits = grid != null ? grid.optJSONArray("habits") : null;
        StringBuilder text = new StringBuilder();
        if (habits != null) {
            for (int index = 0; index < habits.length() && index < 4; index += 1) {
                JSONObject habit = habits.optJSONObject(index);
                if (habit == null) continue;
                if (text.length() > 0) text.append("\n");
                text.append(habit.optString("title", "Habit")).append("  ");
                JSONArray cells = habit.optJSONArray("cells");
                if (cells != null) {
                    for (int cell = 0; cell < cells.length(); cell += 1) {
                        text.append(cells.optBoolean(cell, false) ? "●" : "○");
                    }
                }
            }
        }
        if (text.length() == 0) text.append("No habits yet");
        for (int id : ids) {
            RemoteViews views = new RemoteViews(context.getPackageName(), R.layout.widget_habit_grid);
            views.setTextViewText(R.id.widget_habit_grid_text, text.toString());
            views.setOnClickPendingIntent(R.id.widget_habit_grid_root, openUri(context, "superfocus://tasks", 4400 + id));
            manager.updateAppWidget(id, views);
        }
    }
}
