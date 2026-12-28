package me.superfocus.clone;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;

public class WidgetRefreshReceiver extends BroadcastReceiver {

    public static final String ACTION_REFRESH_WIDGETS = "me.superfocus.clone.action.REFRESH_WIDGETS";

    @Override
    public void onReceive(Context context, Intent intent) {
        if (intent == null || !ACTION_REFRESH_WIDGETS.equals(intent.getAction())) return;
        WidgetUpdater.updateAll(context, BlockingStore.getWidgetSnapshot(context));
    }
}
