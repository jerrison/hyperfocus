package me.superfocus.clone;

import android.Manifest;
import android.app.AlarmManager;
import android.content.ContentValues;
import android.content.ActivityNotFoundException;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageInfo;
import android.content.pm.PackageManager;
import android.content.pm.ResolveInfo;
import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.graphics.Color;
import android.net.Uri;
import android.os.Environment;
import android.os.Build;
import android.os.Bundle;
import android.os.PowerManager;
import android.os.VibrationEffect;
import android.os.Vibrator;
import android.provider.MediaStore;
import android.provider.Settings;
import android.view.View;
import android.view.Window;
import android.speech.RecognitionListener;
import android.speech.RecognizerIntent;
import android.speech.SpeechRecognizer;
import android.util.Base64;
import androidx.appcompat.app.AppCompatActivity;
import androidx.core.app.NotificationManagerCompat;
import androidx.core.content.ContextCompat;
import androidx.core.view.WindowCompat;
import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;
import com.google.mlkit.vision.common.InputImage;
import com.google.mlkit.vision.text.TextRecognition;
import com.google.mlkit.vision.text.TextRecognizer;
import com.google.mlkit.vision.text.latin.TextRecognizerOptions;
import java.io.File;
import java.io.FileOutputStream;
import java.io.OutputStream;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.Collections;
import java.util.HashSet;
import java.util.List;
import java.util.Locale;
import java.util.Set;
import org.json.JSONObject;

@CapacitorPlugin(
    name = "SuperfocusNative",
    permissions = {
        @Permission(alias = "notifications", strings = { Manifest.permission.POST_NOTIFICATIONS }),
        @Permission(alias = "microphone", strings = { Manifest.permission.RECORD_AUDIO })
    }
)
public class SuperfocusNativePlugin extends Plugin {

    private static SuperfocusNativePlugin activeInstance;

    private SpeechRecognizer speechRecognizer;

    @Override
    public void load() {
        activeInstance = this;
    }

    public static void dispatchIntent() {
        SuperfocusNativePlugin plugin = activeInstance;
        if (plugin == null) return;
        try {
            plugin.notifyListeners("intent", new JSObject());
        } catch (Exception ignored) {
            // The web view may not be ready yet; the pending intent stays queued in BlockingStore.
        }
    }

    public static boolean dispatchBack() {
        SuperfocusNativePlugin plugin = activeInstance;
        if (plugin == null) return false;
        try {
            plugin.notifyListeners("backButton", new JSObject());
            return true;
        } catch (Exception exception) {
            return false;
        }
    }

    @Override
    protected void handleOnDestroy() {
        if (activeInstance == this) activeInstance = null;
        destroySpeechRecognizer();
        super.handleOnDestroy();
    }

    @PluginMethod
    public void getStatus(PluginCall call) {
        call.resolve(buildStatus());
    }

    @PluginMethod
    public void openSettings(PluginCall call) {
        String target = call.getString("target", "appDetails");
        Context context = getContext();
        Intent intent;
        if ("accessibility".equals(target)) {
            intent = new Intent(Settings.ACTION_ACCESSIBILITY_SETTINGS);
        } else if ("overlay".equals(target)) {
            intent = new Intent(Settings.ACTION_MANAGE_OVERLAY_PERMISSION, Uri.parse("package:" + context.getPackageName()));
        } else if ("notifications".equals(target)) {
            intent = new Intent(Settings.ACTION_APP_NOTIFICATION_SETTINGS);
            intent.putExtra(Settings.EXTRA_APP_PACKAGE, context.getPackageName());
        } else if ("exactAlarm".equals(target) && Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            intent = new Intent(Settings.ACTION_REQUEST_SCHEDULE_EXACT_ALARM, Uri.parse("package:" + context.getPackageName()));
        } else {
            intent = new Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.parse("package:" + context.getPackageName()));
        }
        intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
        try {
            context.startActivity(intent);
            call.resolve();
        } catch (ActivityNotFoundException exception) {
            call.reject("Could not open settings", "UNAVAILABLE");
        }
    }

    @PluginMethod
    public void requestPermissions(PluginCall call) {
        Context context = getContext();
        List<String> aliases = new ArrayList<>();
        if (
            Boolean.TRUE.equals(call.getBoolean("notifications", false)) &&
            Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU &&
            !hasPermission(context, Manifest.permission.POST_NOTIFICATIONS)
        ) {
            aliases.add("notifications");
        }
        if (Boolean.TRUE.equals(call.getBoolean("microphone", false)) && !hasPermission(context, Manifest.permission.RECORD_AUDIO)) {
            aliases.add("microphone");
        }
        if (aliases.isEmpty()) {
            call.resolve(buildStatus());
            return;
        }
        requestPermissionForAliases(aliases.toArray(new String[0]), call, "permissionsCallback");
    }

    @PermissionCallback
    private void permissionsCallback(PluginCall call) {
        call.resolve(buildStatus());
    }

    @PluginMethod
    public void getInstalledApps(PluginCall call) {
        Context context = getContext();
        PackageManager manager = context.getPackageManager();
        Intent launcher = new Intent(Intent.ACTION_MAIN, null);
        launcher.addCategory(Intent.CATEGORY_LAUNCHER);
        List<ResolveInfo> activities = manager.queryIntentActivities(launcher, 0);
        List<JSObject> apps = new ArrayList<>();
        Set<String> seen = new HashSet<>();
        for (ResolveInfo info : activities) {
            if (info.activityInfo == null) continue;
            String packageName = info.activityInfo.packageName;
            if (packageName == null) continue;
            if (packageName.equals(context.getPackageName()) || BlockingPolicy.isExempt(packageName)) continue;
            if (!seen.add(packageName)) continue;
            CharSequence label = info.loadLabel(manager);
            JSObject app = new JSObject();
            app.put("packageName", packageName);
            app.put("label", label != null && label.length() > 0 ? label.toString() : packageName);
            apps.add(app);
        }
        Collections.sort(apps, (left, right) -> left.optString("label", "").compareToIgnoreCase(right.optString("label", "")));
        JSArray array = new JSArray();
        for (JSObject app : apps) array.put(app);
        JSObject result = new JSObject();
        result.put("apps", array);
        call.resolve(result);
    }

    @PluginMethod
    public void setBlockingConfig(PluginCall call) {
        try {
            JSONObject options = new JSONObject(call.getData().toString());
            BlockingStore.saveBlockingConfig(getContext(), options);
            Notifications.updateFocusNotification(getContext(), BlockingStore.getBlockingConfig(getContext()));
            call.resolve();
        } catch (Exception exception) {
            call.reject("Invalid blocking config", "INVALID_CONFIG");
        }
    }

    @PluginMethod
    public void updateWidgets(PluginCall call) {
        JSObject snapshot = call.getObject("snapshot");
        if (snapshot == null) {
            call.reject("Missing snapshot", "INVALID_SNAPSHOT");
            return;
        }
        String json = snapshot.toString();
        BlockingStore.setWidgetSnapshot(getContext(), json);
        WidgetUpdater.updateAll(getContext(), json);
        call.resolve();
    }

    @PluginMethod
    public void scheduleReminders(PluginCall call) {
        JSArray reminders = call.getArray("reminders");
        if (reminders == null) {
            call.reject("Missing reminders", "INVALID_REMINDERS");
            return;
        }
        String json = reminders.toString();
        JSArray blockIds = call.getArray("blockIds");
        if (blockIds != null) {
            Set<String> activeBlockIds = new HashSet<>();
            for (int index = 0; index < blockIds.length(); index += 1) {
                String blockId = blockIds.optString(index, "");
                if (blockId != null && !blockId.isEmpty()) activeBlockIds.add(blockId);
            }
            BlockingStore.setActiveBlockIds(getContext(), activeBlockIds);
        }
        BlockingStore.setHideDetails(getContext(), call.getBoolean("hideDetails", true));
        BlockingStore.setReminders(getContext(), json);
        ReminderScheduler.reschedule(getContext(), json);
        call.resolve();
    }

    @PluginMethod
    public void scheduleReportNotifications(PluginCall call) {
        JSArray notifications = call.getArray("notifications");
        if (notifications == null) {
            call.reject("Missing notifications", "INVALID_NOTIFICATIONS");
            return;
        }
        try {
            List<Notifications.ReportNotification> items = new ArrayList<>();
            for (int index = 0; index < notifications.length(); index += 1) {
                JSONObject item = notifications.optJSONObject(index);
                if (item == null) continue;
                items.add(
                    new Notifications.ReportNotification(
                        item.optString("id", ""),
                        item.optString("reportId", ""),
                        item.optString("title", ""),
                        item.optString("body", ""),
                        item.optString("url", "")
                    )
                );
            }
            Notifications.scheduleReportNotifications(getContext(), items);
            call.resolve();
        } catch (Exception exception) {
            call.reject("Invalid notifications", "INVALID_NOTIFICATIONS");
        }
    }

    @PluginMethod
    public void getLaunchIntent(PluginCall call) {
        JSONObject pending = BlockingStore.consumePendingIntent(getContext());
        if (pending == null) {
            call.resolve();
            return;
        }
        try {
            call.resolve(new JSObject(pending.toString()));
        } catch (Exception exception) {
            call.resolve();
        }
    }

    @PluginMethod
    public void setSystemBars(PluginCall call) {
        boolean dark = call.getBoolean("dark", false);
        AppCompatActivity activity = getActivity();
        if (activity == null) {
            call.resolve();
            return;
        }
        activity.runOnUiThread(() -> {
            if (activity.isFinishing() || activity.isDestroyed()) return;
            Window window = activity.getWindow();
            View decor = window.getDecorView();
            window.setStatusBarColor(Color.TRANSPARENT);
            window.setNavigationBarColor(Color.TRANSPARENT);
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                window.setStatusBarContrastEnforced(false);
                window.setNavigationBarContrastEnforced(false);
            }
            decor.setBackgroundColor(Color.parseColor(dark ? "#070a10" : "#f5f5f5"));
            int flags = decor.getSystemUiVisibility();
            if (dark) {
                flags &= ~(View.SYSTEM_UI_FLAG_LIGHT_STATUS_BAR | View.SYSTEM_UI_FLAG_LIGHT_NAVIGATION_BAR);
            } else {
                flags |= View.SYSTEM_UI_FLAG_LIGHT_STATUS_BAR | View.SYSTEM_UI_FLAG_LIGHT_NAVIGATION_BAR;
            }
            decor.setSystemUiVisibility(flags);
            WindowCompat.getInsetsController(window, decor).setAppearanceLightStatusBars(!dark);
            WindowCompat.getInsetsController(window, decor).setAppearanceLightNavigationBars(!dark);
        });
        call.resolve();
    }

    @PluginMethod
    public void getAppInfo(PluginCall call) {
        try {
            PackageInfo info = getContext().getPackageManager().getPackageInfo(getContext().getPackageName(), 0);
            JSObject result = new JSObject();
            result.put("versionName", info.versionName != null ? info.versionName : "");
            result.put("versionCode", Build.VERSION.SDK_INT >= Build.VERSION_CODES.P ? info.getLongVersionCode() : info.versionCode);
            call.resolve(result);
        } catch (Exception exception) {
            call.reject("Could not read app info", "UNAVAILABLE");
        }
    }

    @PluginMethod
    public void exitApp(PluginCall call) {
        AppCompatActivity activity = getActivity();
        call.resolve();
        if (activity != null) {
            activity.runOnUiThread(activity::finish);
        }
    }

    @PluginMethod
    public void saveExportFile(PluginCall call) {
        String fileName = call.getString("fileName", "superfocus-data.json");
        String content = call.getString("content", "");
        Context context = getContext();
        try {
            String path = writeExportFile(context, fileName, content);
            JSObject result = new JSObject();
            result.put("path", path);
            call.resolve(result);
        } catch (Exception exception) {
            call.reject("Could not save export", "EXPORT_FAILED");
        }
    }

    private static String writeExportFile(Context context, String fileName, String content) throws Exception {
        byte[] bytes = content.getBytes(StandardCharsets.UTF_8);
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            ContentValues values = new ContentValues();
            values.put(MediaStore.Downloads.DISPLAY_NAME, fileName);
            values.put(MediaStore.Downloads.MIME_TYPE, "application/json");
            values.put(MediaStore.Downloads.RELATIVE_PATH, Environment.DIRECTORY_DOWNLOADS + "/Superfocus");
            Uri uri = context.getContentResolver().insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, values);
            if (uri != null) {
                try (OutputStream stream = context.getContentResolver().openOutputStream(uri)) {
                    if (stream != null) stream.write(bytes);
                }
                return "Downloads/Superfocus/" + fileName;
            }
        }
        File directory = new File(context.getExternalFilesDir(Environment.DIRECTORY_DOWNLOADS), "Superfocus");
        if (!directory.exists() && !directory.mkdirs()) {
            throw new Exception("Could not create export directory");
        }
        File file = new File(directory, fileName);
        try (FileOutputStream stream = new FileOutputStream(file)) {
            stream.write(bytes);
        }
        return file.getAbsolutePath();
    }

    @PluginMethod
    public void vibrate(PluginCall call) {
        int ms = call.getInt("ms", 20);
        Vibrator vibrator = (Vibrator) getContext().getSystemService(Context.VIBRATOR_SERVICE);
        if (vibrator != null && vibrator.hasVibrator()) {
            vibrator.vibrate(VibrationEffect.createOneShot(Math.max(1, ms), VibrationEffect.DEFAULT_AMPLITUDE));
        }
        call.resolve();
    }

    @PluginMethod
    public void recognizeText(PluginCall call) {
        String dataUrl = call.getString("dataUrl");
        String payload = OcrPayload.base64Payload(dataUrl);
        if (payload == null) {
            call.reject("No image to read.", "INVALID_IMAGE");
            return;
        }
        Bitmap bitmap;
        try {
            byte[] bytes = Base64.decode(payload, Base64.DEFAULT);
            bitmap = BitmapFactory.decodeByteArray(bytes, 0, bytes.length);
        } catch (Exception exception) {
            call.reject("No image to read.", "INVALID_IMAGE", exception);
            return;
        }
        if (bitmap == null) {
            call.reject("No image to read.", "INVALID_IMAGE");
            return;
        }
        TextRecognizer recognizer = TextRecognition.getClient(TextRecognizerOptions.DEFAULT_OPTIONS);
        InputImage image = InputImage.fromBitmap(bitmap, 0);
        recognizer
            .process(image)
            .addOnSuccessListener(result -> {
                JSObject response = new JSObject();
                response.put("text", result.getText());
                response.put("available", true);
                call.resolve(response);
            })
            .addOnFailureListener(exception -> call.reject("Could not read text from that image.", "OCR_FAILED", exception))
            .addOnCompleteListener(task -> {
                recognizer.close();
                bitmap.recycle();
            });
    }

    @PluginMethod
    public void speechAvailable(PluginCall call) {
        JSObject result = new JSObject();
        result.put("available", SpeechRecognizer.isRecognitionAvailable(getContext()));
        call.resolve(result);
    }

    @PluginMethod
    public void startSpeech(PluginCall call) {
        final String language = call.getString("language", "en-US");
        final AppCompatActivity activity = getActivity();
        if (activity == null) {
            call.reject("No activity", "UNAVAILABLE");
            return;
        }
        if (!hasPermission(getContext(), Manifest.permission.RECORD_AUDIO)) {
            call.reject("Microphone permission is needed for voice input.", "PERMISSION_DENIED");
            return;
        }
        activity.runOnUiThread(() -> startSpeechOnUiThread(language));
        call.resolve();
    }

    @PluginMethod
    public void stopSpeech(PluginCall call) {
        AppCompatActivity activity = getActivity();
        if (activity != null) {
            activity.runOnUiThread(this::destroySpeechRecognizer);
        } else {
            destroySpeechRecognizer();
        }
        call.resolve();
    }

    private void startSpeechOnUiThread(String language) {
        destroySpeechRecognizer();
        Context context = getContext();
        if (!SpeechRecognizer.isRecognitionAvailable(context)) {
            JSObject error = new JSObject();
            error.put("message", "Speech recognition is not available on this device.");
            notifyListeners("speechError", error);
            notifyListeners("speechEnd", new JSObject());
            return;
        }
        try {
            speechRecognizer = SpeechRecognizer.createSpeechRecognizer(context);
            speechRecognizer.setRecognitionListener(new RecognitionListener() {
                @Override
                public void onReadyForSpeech(Bundle params) {}

                @Override
                public void onBeginningOfSpeech() {}

                @Override
                public void onRmsChanged(float rmsdB) {}

                @Override
                public void onBufferReceived(byte[] buffer) {}

                @Override
                public void onEndOfSpeech() {}

                @Override
                public void onError(int error) {
                    JSObject data = new JSObject();
                    data.put("message", speechErrorMessage(error));
                    notifyListeners("speechError", data);
                    notifyListeners("speechEnd", new JSObject());
                    destroySpeechRecognizer();
                }

                @Override
                public void onResults(Bundle results) {
                    String text = firstResult(results);
                    if (text != null && !text.isEmpty()) {
                        JSObject data = new JSObject();
                        data.put("text", text);
                        data.put("isFinal", true);
                        notifyListeners("speechResult", data);
                    }
                    notifyListeners("speechEnd", new JSObject());
                    destroySpeechRecognizer();
                }

                @Override
                public void onPartialResults(Bundle partialResults) {
                    String text = firstResult(partialResults);
                    if (text != null && !text.isEmpty()) {
                        JSObject data = new JSObject();
                        data.put("text", text);
                        data.put("isFinal", false);
                        notifyListeners("speechPartial", data);
                    }
                }

                @Override
                public void onEvent(int eventType, Bundle params) {}
            });
            Intent intent = new Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH);
            intent.putExtra(RecognizerIntent.EXTRA_LANGUAGE_MODEL, RecognizerIntent.LANGUAGE_MODEL_FREE_FORM);
            String resolvedLanguage = language != null && !language.isEmpty() && !"auto".equals(language)
                ? language
                : Locale.getDefault().toLanguageTag();
            intent.putExtra(RecognizerIntent.EXTRA_LANGUAGE, resolvedLanguage);
            intent.putExtra(RecognizerIntent.EXTRA_PARTIAL_RESULTS, true);
            intent.putExtra(RecognizerIntent.EXTRA_MAX_RESULTS, 1);
            speechRecognizer.startListening(intent);
        } catch (Exception exception) {
            JSObject data = new JSObject();
            data.put("message", "Speech recognition could not start.");
            notifyListeners("speechError", data);
            notifyListeners("speechEnd", new JSObject());
        }
    }

    private void destroySpeechRecognizer() {
        if (speechRecognizer == null) return;
        try {
            speechRecognizer.stopListening();
            speechRecognizer.destroy();
        } catch (Exception ignored) {
            // The recognizer may already be released.
        }
        speechRecognizer = null;
    }

    private static String firstResult(Bundle results) {
        if (results == null) return null;
        ArrayList<String> matches = results.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION);
        if (matches == null || matches.isEmpty()) return null;
        return matches.get(0);
    }

    private static String speechErrorMessage(int error) {
        switch (error) {
            case SpeechRecognizer.ERROR_AUDIO:
                return "Audio recording error.";
            case SpeechRecognizer.ERROR_INSUFFICIENT_PERMISSIONS:
                return "Microphone permission is needed for voice input.";
            case SpeechRecognizer.ERROR_NETWORK:
            case SpeechRecognizer.ERROR_NETWORK_TIMEOUT:
                return "Speech recognition needs a network connection.";
            case SpeechRecognizer.ERROR_NO_MATCH:
                return "I didn't catch that. Try again.";
            case SpeechRecognizer.ERROR_RECOGNIZER_BUSY:
                return "Speech recognition is busy. Try again in a moment.";
            case SpeechRecognizer.ERROR_SPEECH_TIMEOUT:
                return "I didn't hear anything. Try again.";
            default:
                return "Speech recognition failed.";
        }
    }

    private JSObject buildStatus() {
        Context context = getContext();
        JSObject status = new JSObject();
        status.put("accessibility", isAccessibilityServiceEnabled(context));
        status.put("overlay", Settings.canDrawOverlays(context));
        status.put("notifications", NotificationManagerCompat.from(context).areNotificationsEnabled());
        status.put("exactAlarm", canScheduleExactAlarms(context));
        status.put("microphone", hasPermission(context, Manifest.permission.RECORD_AUDIO));
        status.put("camera", false);
        status.put("batteryUnrestricted", isIgnoringBatteryOptimizations(context));
        return status;
    }

    private static boolean hasPermission(Context context, String permission) {
        return ContextCompat.checkSelfPermission(context, permission) == PackageManager.PERMISSION_GRANTED;
    }

    private static boolean isAccessibilityServiceEnabled(Context context) {
        try {
            String enabled = Settings.Secure.getString(context.getContentResolver(), Settings.Secure.ENABLED_ACCESSIBILITY_SERVICES);
            if (enabled == null || enabled.isEmpty()) return false;
            String full = context.getPackageName() + "/" + SuperfocusAccessibilityService.class.getName();
            String shortName = context.getPackageName() + "/." + SuperfocusAccessibilityService.class.getSimpleName();
            for (String entry : enabled.split(":")) {
                if (entry.equalsIgnoreCase(full) || entry.equalsIgnoreCase(shortName)) return true;
            }
        } catch (Exception ignored) {
            // Fall through to disabled.
        }
        return false;
    }

    private static boolean canScheduleExactAlarms(Context context) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.S) return true;
        AlarmManager manager = (AlarmManager) context.getSystemService(Context.ALARM_SERVICE);
        return manager != null && manager.canScheduleExactAlarms();
    }

    private static boolean isIgnoringBatteryOptimizations(Context context) {
        PowerManager manager = (PowerManager) context.getSystemService(Context.POWER_SERVICE);
        return manager != null && manager.isIgnoringBatteryOptimizations(context.getPackageName());
    }
}
