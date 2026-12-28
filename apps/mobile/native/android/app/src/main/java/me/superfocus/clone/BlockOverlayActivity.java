package me.superfocus.clone;

import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.window.OnBackInvokedDispatcher;
import androidx.appcompat.app.AppCompatActivity;
import java.lang.ref.WeakReference;

public class BlockOverlayActivity extends AppCompatActivity {

    private static WeakReference<BlockOverlayActivity> activeActivity;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        setContentView(R.layout.activity_block_overlay);
        activeActivity = new WeakReference<>(this);
        BlockingStore.BlockingConfig config = BlockingStore.getBlockingConfig(this);
        String blockedPackage = getIntent() != null ? getIntent().getStringExtra("blocked_package") : null;
        BlockOverlayController.bind(findViewById(android.R.id.content), this, config, blockedPackage);
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            getOnBackInvokedDispatcher().registerOnBackInvokedCallback(
                OnBackInvokedDispatcher.PRIORITY_DEFAULT,
                () -> {
                    // Keep the blocking screen in front until focus is paused or ended.
                }
            );
        }
    }

    @Override
    protected void onResume() {
        super.onResume();
        BlockingStore.BlockingConfig config = BlockingStore.getBlockingConfig(this);
        if (!config.isActive()) finish();
    }

    @Override
    protected void onDestroy() {
        if (activeActivity != null && activeActivity.get() == this) activeActivity = null;
        super.onDestroy();
    }

    @Override
    public void onBackPressed() {
        // Keep the blocking screen in front until focus is paused or ended.
    }

    static void finishActive() {
        BlockOverlayActivity activity = activeActivity != null ? activeActivity.get() : null;
        if (activity == null || activity.isFinishing()) return;
        new Handler(Looper.getMainLooper()).post(activity::finish);
    }
}
