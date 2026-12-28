package me.superfocus.clone;

import android.content.Context;
import android.content.Intent;
import android.content.pm.ApplicationInfo;
import android.content.pm.PackageManager;
import android.graphics.Color;
import android.graphics.PixelFormat;
import android.net.Uri;
import android.os.SystemClock;
import android.provider.Settings;
import android.util.Log;
import android.view.Gravity;
import android.view.KeyEvent;
import android.view.LayoutInflater;
import android.view.View;
import android.view.WindowManager;
import android.widget.TextView;

public final class BlockOverlayController {

    private static final long FALLBACK_RELAUNCH_MS = 2000L;
    private static View overlayView;
    private static WindowManager windowManager;
    private static String shownPackage;
    private static String fallbackPackage;
    private static long fallbackShownAt;
    private static long suppressUntil;

    private BlockOverlayController() {}

    public static boolean isShowing() {
        return overlayView != null || (fallbackPackage != null && SystemClock.elapsedRealtime() - fallbackShownAt < FALLBACK_RELAUNCH_MS);
    }

    public static String shownPackage() {
        return shownPackage;
    }

    public static boolean isSuppressed() {
        return SystemClock.elapsedRealtime() < suppressUntil;
    }

    private static void suppressBriefly() {
        suppressUntil = SystemClock.elapsedRealtime() + 5000L;
    }

    public static void clearSuppression() {
        suppressUntil = 0L;
    }

    public static void show(Context context, BlockingStore.BlockingConfig config, String blockedPackage) {
        Context appContext = context.getApplicationContext();
        if (overlayView != null) {
            if (blockedPackage != null && blockedPackage.equals(shownPackage)) return;
            hide(appContext);
        }
        if (!Settings.canDrawOverlays(appContext)) {
            long now = SystemClock.elapsedRealtime();
            if (blockedPackage != null && blockedPackage.equals(fallbackPackage) && now - fallbackShownAt < FALLBACK_RELAUNCH_MS) {
                return;
            }
            fallbackPackage = blockedPackage;
            fallbackShownAt = now;
            Log.w("SuperfocusBlocking", "Overlay permission missing; using fallback activity");
            launchFallbackActivity(appContext, blockedPackage);
            return;
        }
        WindowManager manager = (WindowManager) appContext.getSystemService(Context.WINDOW_SERVICE);
        if (manager == null) return;
        View view = LayoutInflater.from(appContext).inflate(R.layout.activity_block_overlay, null);
        bind(view, appContext, config, blockedPackage);
        WindowManager.LayoutParams params = new WindowManager.LayoutParams(
            WindowManager.LayoutParams.MATCH_PARENT,
            WindowManager.LayoutParams.MATCH_PARENT,
            WindowManager.LayoutParams.TYPE_APPLICATION_OVERLAY,
            WindowManager.LayoutParams.FLAG_LAYOUT_IN_SCREEN,
            PixelFormat.TRANSLUCENT
        );
        params.gravity = Gravity.TOP | Gravity.START;
        view.setFocusableInTouchMode(true);
        view.setOnKeyListener((v, keyCode, event) -> keyCode == KeyEvent.KEYCODE_BACK);
        try {
            manager.addView(view, params);
            view.requestFocus();
            overlayView = view;
            windowManager = manager;
            shownPackage = blockedPackage;
            Log.i("SuperfocusBlocking", "Overlay shown for " + blockedPackage);
        } catch (Exception exception) {
            Log.w("SuperfocusBlocking", "Overlay failed; using fallback activity", exception);
            launchFallbackActivity(appContext, blockedPackage);
        }
    }

    public static void hide(Context context) {
        fallbackPackage = null;
        fallbackShownAt = 0L;
        if (overlayView == null) return;
        Log.i("SuperfocusBlocking", "Overlay hidden");
        try {
            if (windowManager != null) windowManager.removeView(overlayView);
        } catch (Exception ignored) {
            // The window may already be detached.
        }
        overlayView = null;
        windowManager = null;
        shownPackage = null;
    }

    static void bind(View view, Context context, BlockingStore.BlockingConfig config, String blockedPackage) {
        TextView title = view.findViewById(R.id.block_overlay_title);
        TextView message = view.findViewById(R.id.block_overlay_message);
        View accent = view.findViewById(R.id.block_overlay_accent);
        View pause = view.findViewById(R.id.block_overlay_pause);
        View end = view.findViewById(R.id.block_overlay_end);
        View open = view.findViewById(R.id.block_overlay_open);
        String appLabel = appLabel(context, blockedPackage);
        if (title != null) title.setText(R.string.block_overlay_title);
        if (message != null) {
            String copy = config != null && config.focusLabel != null && !config.focusLabel.isEmpty()
                ? context.getString(R.string.block_overlay_message_focus, config.focusLabel, appLabel)
                : context.getString(R.string.block_overlay_message, appLabel);
            message.setText(copy);
        }
        if (accent != null && config != null && config.focusGoalColor != null) {
            accent.setBackgroundColor(goalColor(config.focusGoalColor));
        }
        if (pause != null) {
            pause.setOnClickListener(v -> {
                suppressBriefly();
                hide(context);
                sendFocusControl(context, "pause");
            });
        }
        if (end != null) {
            end.setOnClickListener(v -> {
                suppressBriefly();
                hide(context);
                sendFocusControl(context, "end");
            });
        }
        if (open != null) {
            open.setOnClickListener(v -> {
                hide(context);
                openAppWithUri(context, "superfocus://focus");
            });
        }
    }

    private static int goalColor(String value) {
        if (value == null) return Color.parseColor("#6366F1");
        switch (value.toLowerCase(java.util.Locale.ROOT)) {
            case "orange":
                return Color.parseColor("#F59E0B");
            case "blue":
                return Color.parseColor("#3B82F6");
            case "green":
                return Color.parseColor("#10B981");
            case "red":
                return Color.parseColor("#EF4444");
            case "purple":
                return Color.parseColor("#8B5CF6");
            case "pink":
                return Color.parseColor("#EC4899");
            case "yellow":
                return Color.parseColor("#EAB308");
            case "teal":
                return Color.parseColor("#14B8A6");
            case "indigo":
                return Color.parseColor("#6366F1");
            default:
                try {
                    return Color.parseColor(value);
                } catch (Exception ignored) {
                    return Color.parseColor("#6366F1");
                }
        }
    }

    static String appLabel(Context context, String packageName) {
        if (packageName == null || packageName.isEmpty()) return context.getString(R.string.block_overlay_unknown_app);
        try {
            PackageManager manager = context.getPackageManager();
            ApplicationInfo info = manager.getApplicationInfo(packageName, 0);
            CharSequence label = manager.getApplicationLabel(info);
            if (label != null && label.length() > 0) return label.toString();
        } catch (Exception ignored) {
            // Fall back to the package name when the app is not visible to us.
        }
        return packageName;
    }

    private static void sendFocusControl(Context context, String action) {
        Intent intent = new Intent(context, FocusControlReceiver.class);
        intent.setAction(FocusControlReceiver.ACTION_FOCUS_CONTROL);
        intent.putExtra(FocusControlReceiver.EXTRA_ACTION, action);
        try {
            context.sendBroadcast(intent);
        } catch (Exception ignored) {
            // The overlay stays hidden until the next focus tick.
        }
    }

    static void openAppWithUri(Context context, String uri) {
        Intent intent = new Intent(Intent.ACTION_VIEW, Uri.parse(uri));
        intent.setClass(context, MainActivity.class);
        intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_CLEAR_TOP);
        try {
            context.startActivity(intent);
        } catch (Exception ignored) {
            // If the app cannot be opened, the overlay stays hidden until the next focus tick.
        }
    }

    private static void launchFallbackActivity(Context context, String blockedPackage) {
        Intent intent = new Intent(context, BlockOverlayActivity.class);
        intent.putExtra("blocked_package", blockedPackage);
        intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_CLEAR_TOP);
        try {
            context.startActivity(intent);
        } catch (Exception ignored) {
            // Background activity starts can be refused; the accessibility service retries on the next tick.
        }
    }
}
