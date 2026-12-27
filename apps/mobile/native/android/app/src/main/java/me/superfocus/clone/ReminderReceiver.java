package me.superfocus.clone;

import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.net.Uri;
import androidx.core.app.NotificationCompat;

public class ReminderReceiver extends BroadcastReceiver {

    public static final String ACTION_REMINDER = "me.superfocus.clone.action.REMINDER";

    @Override
    public void onReceive(Context context, Intent intent) {
        if (intent == null || !ACTION_REMINDER.equals(intent.getAction())) return;
        Notifications.ensureChannels(context);
        String id = intent.getStringExtra("id");
        String title = intent.getStringExtra("title");
        String body = intent.getStringExtra("body");
        String blockId = intent.getStringExtra("blockId");
        String occurrenceDate = intent.getStringExtra("occurrenceDate");
        if (title == null || title.isEmpty()) title = context.getString(R.string.app_name);
        if (body == null) body = "";
        String encodedBlock = blockId == null ? "" : Uri.encode(blockId);
        String blockUri = "superfocus://block/" + encodedBlock;
        if (occurrenceDate != null && !occurrenceDate.isEmpty()) {
            blockUri += "?date=" + Uri.encode(occurrenceDate);
        }
        PendingIntent contentIntent = openIntent(context, blockUri, requestCode(id));
        NotificationCompat.Builder builder = new NotificationCompat.Builder(context, Notifications.CHANNEL_REMINDERS)
            .setSmallIcon(R.drawable.ic_stat_focus)
            .setContentTitle(title)
            .setContentText(body)
            .setStyle(new NotificationCompat.BigTextStyle().bigText(body))
            .setPriority(NotificationCompat.PRIORITY_HIGH)
            .setAutoCancel(true)
            .setContentIntent(contentIntent);
        if (blockId != null && !blockId.isEmpty()) {
            PendingIntent focusIntent = openIntent(context, "superfocus://focus/" + encodedBlock, requestCode(id + ":focus"));
            builder.addAction(0, context.getString(R.string.notification_action_start_focus), focusIntent);
        }
        NotificationManager manager = (NotificationManager) context.getSystemService(Context.NOTIFICATION_SERVICE);
        if (manager != null) manager.notify(requestCode(id), builder.build());
    }

    private static PendingIntent openIntent(Context context, String uri, int requestCode) {
        Intent intent = new Intent(Intent.ACTION_VIEW, Uri.parse(uri));
        intent.setClass(context, MainActivity.class);
        intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_CLEAR_TOP);
        return PendingIntent.getActivity(context, requestCode, intent, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
    }

    private static int requestCode(String id) {
        return id == null ? 0 : id.hashCode();
    }
}
