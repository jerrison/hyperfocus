package me.superfocus.clone;

import android.content.Intent;
import android.net.Uri;
import android.os.Bundle;
import androidx.activity.EdgeToEdge;
import com.getcapacitor.BridgeActivity;
import org.json.JSONObject;

public class MainActivity extends BridgeActivity {

    public static final String ACTION_INTERNAL_FOCUS_CONTROL = "me.superfocus.clone.action.INTERNAL_FOCUS_CONTROL";

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        registerPlugin(SuperfocusNativePlugin.class);
        super.onCreate(savedInstanceState);
        EdgeToEdge.enable(this);
        Notifications.ensureChannels(this);
        if (savedInstanceState == null) handleIntent(getIntent());
        SuperfocusNativePlugin.dispatchIntent();
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        setIntent(intent);
        handleIntent(intent);
        SuperfocusNativePlugin.dispatchIntent();
    }

    private void handleIntent(Intent intent) {
        if (intent == null) return;
        try {
            JSONObject payload = new JSONObject();
            String action = intent.getAction();
            if (Intent.ACTION_SEND.equals(action)) {
                CharSequence text = intent.getCharSequenceExtra(Intent.EXTRA_TEXT);
                payload.put("action", "share");
                payload.put("text", text != null ? text.toString() : "");
            } else if (Intent.ACTION_VIEW.equals(action) && intent.getData() != null) {
                Uri data = intent.getData();
                if (!"superfocus".equals(data.getScheme())) return;
                if (isExternalFocusControl(data)) return;
                payload.put("action", "openUrl");
                payload.put("url", data.toString());
            } else if (ACTION_INTERNAL_FOCUS_CONTROL.equals(action)) {
                String pending = BlockingStore.consumePendingFocusAction(this);
                if (!"pause".equals(pending) && !"end".equals(pending)) return;
                payload.put("action", "openUrl");
                payload.put("url", "superfocus://focus/" + pending);
            } else {
                return;
            }
            BlockingStore.setPendingIntent(this, payload);
        } catch (Exception ignored) {
            // Malformed intents are ignored; the app still opens normally.
        }
    }

    private static boolean isExternalFocusControl(Uri data) {
        String host = data.getHost();
        String path = data.getPath();
        String combined = (host != null ? host : "") + "/" + (path != null ? path : "");
        String[] rawSegments = combined.split("/");
        String first = null;
        String second = null;
        for (String segment : rawSegments) {
            if (segment == null || segment.isEmpty()) continue;
            if (first == null) first = segment;
            else {
                second = segment;
                break;
            }
        }
        return "focus".equals(first) && ("pause".equals(second) || "end".equals(second));
    }
}
