package com.vibeaudio.app;

import android.Manifest;
import android.content.pm.ActivityInfo;
import android.content.pm.PackageManager;
import android.os.Build;
import android.os.Bundle;
import android.view.View;
import android.webkit.WebView;
import androidx.activity.result.ActivityResultLauncher;
import androidx.activity.result.contract.ActivityResultContracts;
import androidx.annotation.OptIn;
import androidx.core.content.ContextCompat;
import androidx.core.graphics.Insets;
import androidx.core.view.ViewCompat;
import androidx.core.view.WindowInsetsCompat;
import androidx.media3.common.util.UnstableApi;
import com.vibeaudio.app.ai.VibeAiPlugin;
import com.vibeaudio.app.tools.VibeToolsPlugin;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    private int lastTopDp = -1;
    private int lastBottomDp = -1;
    private final ActivityResultLauncher<String> notificationPermissionLauncher =
        registerForActivityResult(new ActivityResultContracts.RequestPermission(), granted -> {});

    @OptIn(markerClass = UnstableApi.class)
    @Override
    public void onCreate(Bundle savedInstanceState) {
        registerPlugin(Media3AudioPlugin.class);
        registerPlugin(SafLibraryPlugin.class);
        registerPlugin(VibeDownloaderPlugin.class);
        registerPlugin(VibeAiPlugin.class);
        registerPlugin(VibeToolsPlugin.class);
        super.onCreate(savedInstanceState);

        // Apply default portrait lock if preference enabled (default: true for phone ergonomics)
        boolean lockPortrait = getSharedPreferences(VibeServiceActions.AUTO_PREFS, MODE_PRIVATE)
            .getBoolean("lock_portrait", true);
        setRequestedOrientation(lockPortrait
            ? ActivityInfo.SCREEN_ORIENTATION_PORTRAIT
            : ActivityInfo.SCREEN_ORIENTATION_UNSPECIFIED);

        // Request POST_NOTIFICATIONS on Android 13+ so Media3 foreground playback controls are visible
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            if (ContextCompat.checkSelfPermission(this, Manifest.permission.POST_NOTIFICATIONS)
                != PackageManager.PERMISSION_GRANTED) {
                notificationPermissionLauncher.launch(Manifest.permission.POST_NOTIFICATIONS);
            }
        }

        // Forward real Android 15 edge-to-edge / 3-button nav bar insets to WebView CSS variables
        View root = findViewById(android.R.id.content);
        if (root != null) {
            ViewCompat.setOnApplyWindowInsetsListener(root, (view, windowInsets) -> {
                Insets bars = windowInsets.getInsets(
                    WindowInsetsCompat.Type.systemBars() | WindowInsetsCompat.Type.displayCutout()
                );
                float density = getResources().getDisplayMetrics().density;
                int topDp = Math.round(bars.top / density);
                int bottomDp = Math.round(bars.bottom / density);
                if (topDp != lastTopDp || bottomDp != lastBottomDp) {
                    lastTopDp = topDp;
                    lastBottomDp = bottomDp;
                    pushInsetsToWebView(topDp, bottomDp);
                }
                return windowInsets;
            });
            ViewCompat.requestApplyInsets(root);
        }
    }

    @Override
    public void onResume() {
        super.onResume();
        if (lastTopDp >= 0 && lastBottomDp >= 0) {
            pushInsetsToWebView(lastTopDp, lastBottomDp);
        }
    }

    private void pushInsetsToWebView(int topDp, int bottomDp) {
        if (bridge == null) return;
        WebView webView = bridge.getWebView();
        if (webView == null) return;
        String js = "(function(){var a=function(){if(document.documentElement){"
            + "document.documentElement.style.setProperty('--android-safe-top','" + topDp + "px');"
            + "document.documentElement.style.setProperty('--android-safe-bottom','" + bottomDp + "px');}};"
            + "if(document.documentElement){a();}else{document.addEventListener('DOMContentLoaded',a,{once:true});}})();";
        webView.post(() -> webView.evaluateJavascript(js, null));
    }
}
