package me.superfocus.clone;

import android.accessibilityservice.AccessibilityService;
import android.accessibilityservice.AccessibilityServiceInfo;
import android.content.SharedPreferences;
import android.os.Handler;
import android.os.Looper;
import android.util.Log;
import android.view.accessibility.AccessibilityEvent;
import android.view.accessibility.AccessibilityNodeInfo;

public class SuperfocusAccessibilityService extends AccessibilityService {

    private static final String TAG = "SuperfocusBlocking";
    private static final long TICK_MS = 500L;

    private final Handler handler = new Handler(Looper.getMainLooper());
    private SharedPreferences prefs;
    private String foregroundPackage;
    private String lastShownPackage;
    private boolean ticking;

    private final Runnable tick = new Runnable() {
        @Override
        public void run() {
            ticking = false;
            if (!BlockingStore.getBlockingConfig(SuperfocusAccessibilityService.this).isActive()) {
                stopAndHide();
                return;
            }
            if (foregroundPackage == null || foregroundPackage.equals(getPackageName())) {
                String active = activeWindowPackage();
                if (active != null && !active.equals(getPackageName())) foregroundPackage = active;
            }
            evaluate();
            if (BlockingStore.getBlockingConfig(SuperfocusAccessibilityService.this).isActive()) scheduleTick();
            else stopAndHide();
        }
    };

    private final SharedPreferences.OnSharedPreferenceChangeListener prefsListener = (sharedPreferences, key) -> {
        if (
            key != null &&
            !key.startsWith("blocking_") &&
            !key.equals("focus_active") &&
            !key.equals("paused") &&
            !key.equals("session_started_at") &&
            !key.equals("focus_label") &&
            !key.equals("focus_goal_color")
        ) {
            return;
        }
        if (BlockingStore.getBlockingConfig(this).isActive()) {
            BlockOverlayController.clearSuppression();
            foregroundPackage = null;
            lastShownPackage = null;
            scheduleTick();
        } else {
            stopAndHide();
        }
    };

    @Override
    protected void onServiceConnected() {
        super.onServiceConnected();
        AccessibilityServiceInfo info = getServiceInfo();
        if (info != null) {
            info.eventTypes = AccessibilityEvent.TYPE_WINDOW_STATE_CHANGED;
            info.feedbackType = AccessibilityServiceInfo.FEEDBACK_GENERIC;
            info.notificationTimeout = 100;
            setServiceInfo(info);
        }
        foregroundPackage = getPackageName();
        prefs = BlockingStore.prefs(this);
        prefs.registerOnSharedPreferenceChangeListener(prefsListener);
        Log.i(TAG, "Accessibility service connected");
        if (BlockingStore.getBlockingConfig(this).isActive()) scheduleTick();
    }

    @Override
    public void onAccessibilityEvent(AccessibilityEvent event) {
        if (event == null) return;
        if (event.getEventType() != AccessibilityEvent.TYPE_WINDOW_STATE_CHANGED) return;
        if (!BlockingStore.getBlockingConfig(this).isActive()) {
            stopAndHide();
            return;
        }
        CharSequence packageName = event.getPackageName();
        if (packageName == null) return;
        String pkg = packageName.toString();
        CharSequence className = event.getClassName();
        String cls = className != null ? className.toString() : "";
        if (pkg.equals(getPackageName())) {
            if (cls.contains("BlockOverlayActivity")) {
                foregroundPackage = pkg;
                evaluate();
                return;
            }
            if (BlockOverlayController.isShowing() && !cls.contains("MainActivity")) return;
        }
        foregroundPackage = pkg;
        scheduleTick();
        evaluate();
    }

    private void scheduleTick() {
        if (ticking) return;
        ticking = true;
        handler.postDelayed(tick, TICK_MS);
    }

    private void stopAndHide() {
        handler.removeCallbacks(tick);
        ticking = false;
        BlockOverlayController.hide(this);
        BlockOverlayActivity.finishActive();
        lastShownPackage = null;
    }

    private String activeWindowPackage() {
        try {
            AccessibilityNodeInfo root = getRootInActiveWindow();
            if (root != null && root.getPackageName() != null) return root.getPackageName().toString();
        } catch (Exception ignored) {
            // Fall back to the last window event package.
        }
        return null;
    }

    private void evaluate() {
        BlockingStore.BlockingConfig config = BlockingStore.getBlockingConfig(this);
        if (!config.isActive()) {
            stopAndHide();
            return;
        }
        if (BlockOverlayController.isSuppressed()) {
            BlockOverlayController.hide(this);
            lastShownPackage = null;
            return;
        }
        String current = foregroundPackage;
        if (current == null || current.isEmpty() || current.equals(getPackageName())) {
            BlockOverlayController.hide(this);
            lastShownPackage = null;
            return;
        }
        if (config.shouldBlock(current)) {
            if (!current.equals(lastShownPackage) || !BlockOverlayController.isShowing()) {
                Log.i(TAG, "Blocking foreground app " + current + " for focus " + config.focusLabel);
                BlockOverlayController.show(this, config, current);
                lastShownPackage = current;
            }
        } else {
            BlockOverlayController.hide(this);
            lastShownPackage = null;
        }
    }

    @Override
    public void onInterrupt() {
        stopAndHide();
    }

    @Override
    public void onDestroy() {
        if (prefs != null) prefs.unregisterOnSharedPreferenceChangeListener(prefsListener);
        handler.removeCallbacks(tick);
        ticking = false;
        BlockOverlayController.hide(this);
        BlockOverlayActivity.finishActive();
        super.onDestroy();
    }
}
