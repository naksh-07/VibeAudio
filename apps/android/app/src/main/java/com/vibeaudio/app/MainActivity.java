package com.vibeaudio.app;

import android.os.Bundle;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    @Override
    public void onCreate(Bundle savedInstanceState) {
        registerPlugin(Media3AudioPlugin.class);
        registerPlugin(SafLibraryPlugin.class);
        registerPlugin(VibeDownloaderPlugin.class);
        super.onCreate(savedInstanceState);
    }
}
