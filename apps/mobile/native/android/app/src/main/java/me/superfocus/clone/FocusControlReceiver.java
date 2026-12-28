package me.superfocus.clone;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;

public class FocusControlReceiver extends BroadcastReceiver {

    public static final String ACTION_FOCUS_CONTROL = "me.superfocus.clone.action.FOCUS_CONTROL";
    public static final String EXTRA_ACTION = "action";

    @Override
    public void onReceive(Context context, Intent intent) {
        if (intent == null || !ACTION_FOCUS_CONTROL.equals(intent.getAction())) return;
        String action = intent.getStringExtra(EXTRA_ACTION);
        if (!"pause".equals(action) && !"end".equals(action)) return;
        BlockingStore.setPendingFocusAction(context, action);
        Intent launch = new Intent(context, MainActivity.class);
        launch.setAction(MainActivity.ACTION_INTERNAL_FOCUS_CONTROL);
        launch.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_CLEAR_TOP);
        try {
            context.startActivity(launch);
        } catch (Exception ignored) {
            // The pending action stays queued until the app is opened next.
        }
    }
}
