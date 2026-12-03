package eu.getnodo.app;

import android.os.Bundle;
import androidx.core.splashscreen.SplashScreen;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        // AndroidX launch screen ("n." on navy) on every Android version, not only 12 and later.
        SplashScreen.installSplashScreen(this);
        registerPlugin(NodoSettingsPlugin.class);
        super.onCreate(savedInstanceState);
    }
}
