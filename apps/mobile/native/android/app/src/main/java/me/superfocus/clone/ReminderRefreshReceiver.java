package me.superfocus.clone;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;

public class ReminderRefreshReceiver extends BroadcastReceiver {

    public static final String ACTION_REFRESH = "me.superfocus.clone.action.REFRESH_REMINDERS";

    @Override
    public void onReceive(Context context, Intent intent) {
        if (intent == null || !ACTION_REFRESH.equals(intent.getAction())) return;
        ReminderScheduler.reschedule(context, BlockingStore.getReminders(context));
        WidgetUpdater.updateAll(context, BlockingStore.getWidgetSnapshot(context));
    }
}
