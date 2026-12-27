package mv.fareflow.app;

import android.Manifest;
import android.annotation.SuppressLint;
import android.app.Activity;
import android.app.AlertDialog;
import android.content.ActivityNotFoundException;
import android.content.ClipData;
import android.content.ContentValues;
import android.content.Intent;
import android.content.pm.ApplicationInfo;
import android.graphics.Color;
import android.graphics.Typeface;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Environment;
import android.provider.MediaStore;
import android.provider.Settings;
import android.util.Base64;
import android.view.Gravity;
import android.view.View;
import android.view.ViewGroup;
import android.webkit.CookieManager;
import android.webkit.JavascriptInterface;
import android.webkit.JsResult;
import android.webkit.RenderProcessGoneDetail;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.Button;
import android.widget.FrameLayout;
import android.widget.ImageView;
import android.widget.LinearLayout;
import android.widget.TextView;
import android.widget.Toast;
import android.window.OnBackInvokedDispatcher;

import androidx.core.app.NotificationManagerCompat;
import androidx.core.content.FileProvider;
import androidx.core.graphics.Insets;
import androidx.core.view.ViewCompat;
import androidx.core.view.WindowCompat;
import androidx.core.view.WindowInsetsCompat;
import androidx.core.view.WindowInsetsControllerCompat;
import androidx.webkit.WebViewCompat;
import androidx.webkit.WebViewFeature;

import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.util.ArrayList;
import java.util.Collections;
import java.util.List;
import java.util.Locale;

/**
 * Shows the live FareFlow web app, so web releases reach this app without a new APK.
 * The page's service worker keeps it working offline after the first open.
 * assets/bridge.js adapts the page to the phone and talks to {@link Bridge}. The web files know nothing about this app.
 */
public class MainActivity extends Activity {
    static final String HOME = "https://shahyd505-commits.github.io/fareflow/";
    static final String PUSH_TRIPS = "window.FFTrips&&FFTrips.fromPhone()";
    private static final int PICK_FILE = 1, SAVE_FILE = 2, ASK_TRIPS = 3;

    static MainActivity live; // while the app has its page open, in front or not

    private FrameLayout root;
    private WebView web;
    private LinearLayout cover;       // splash, and the "no connection" screen
    private View coverMessage;
    private boolean loadFailed, bridgeAtStart;
    private volatile String insets = "0,0"; // top,bottom in CSS pixels

    private ValueCallback<Uri[]> fileCallback;
    private File cameraFile;
    private byte[] pendingSave;

    @Override
    protected void onCreate(Bundle state) {
        super.onCreate(state);
        live = this;
        TripService.closeHiddenPage();
        WindowCompat.setDecorFitsSystemWindows(getWindow(), false);
        if (Build.VERSION.SDK_INT >= 29) getWindow().setNavigationBarContrastEnforced(false);
        if ((getApplicationInfo().flags & ApplicationInfo.FLAG_DEBUGGABLE) != 0) WebView.setWebContentsDebuggingEnabled(true);

        root = new FrameLayout(this);
        root.setBackgroundColor(getColor(R.color.teal));
        setContentView(root);
        buildCover();
        buildWeb();
        ViewCompat.setOnApplyWindowInsetsListener(root, (v, w) -> {
            Insets bars = w.getInsets(WindowInsetsCompat.Type.systemBars() | WindowInsetsCompat.Type.displayCutout());
            int keyboard = w.getInsets(WindowInsetsCompat.Type.ime()).bottom;
            // The page draws behind the bars and pads itself; the keyboard shrinks the page instead.
            root.setPadding(bars.left, 0, bars.right, keyboard);
            float d = getResources().getDisplayMetrics().density;
            insets = String.format(Locale.US, "%.1f,%.1f", bars.top / d, keyboard > 0 ? 0f : bars.bottom / d);
            pushInsets();
            return WindowInsetsCompat.CONSUMED;
        });
        if (Build.VERSION.SDK_INT >= 33) {
            getOnBackInvokedDispatcher().registerOnBackInvokedCallback(OnBackInvokedDispatcher.PRIORITY_DEFAULT, this::goBack);
        }
        load();
    }

    // ---------- page ----------

    private void buildWeb() {
        web = new WebView(this);
        web.setBackgroundColor(getColor(R.color.teal));
        web.setOverScrollMode(View.OVER_SCROLL_NEVER);
        web.setVerticalScrollBarEnabled(false);
        setUp(web);
        web.addJavascriptInterface(new Bridge(), "FareFlowAndroid");
        bridgeAtStart = WebViewFeature.isFeatureSupported(WebViewFeature.DOCUMENT_START_SCRIPT);
        if (bridgeAtStart) {
            WebViewCompat.addDocumentStartJavaScript(web, bridgeScript(), Collections.singleton("https://" + Uri.parse(HOME).getHost()));
        }
        web.setWebViewClient(new Client());
        web.setWebChromeClient(new Chrome());
        root.addView(web, 0, new FrameLayout.LayoutParams(-1, -1));
    }

    @SuppressLint("SetJavaScriptEnabled") // only our own page is loaded
    static void setUp(WebView w) {
        WebSettings s = w.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setAllowFileAccess(false);
        s.setAllowContentAccess(false);
        s.setTextZoom(100); // same text size as the web app
        s.setUserAgentString(s.getUserAgentString() + " FareFlowAndroid/1.2");
        CookieManager.getInstance().setAcceptThirdPartyCookies(w, false);
    }

    private String bridgeScript() {
        try (InputStream in = getAssets().open("bridge.js")) {
            ByteArrayOutputStream out = new ByteArrayOutputStream();
            byte[] buf = new byte[8192];
            for (int n; (n = in.read(buf)) > 0; ) out.write(buf, 0, n);
            return out.toString("UTF-8");
        } catch (IOException e) {
            throw new IllegalStateException(e);
        }
    }

    private void load() {
        loadFailed = false;
        coverMessage.setVisibility(View.GONE);
        web.loadUrl(HOME);
    }

    private void pushInsets() {
        String[] p = insets.split(",");
        web.evaluateJavascript("window.FFAndroid&&FFAndroid.setInsets(" + p[0] + "," + p[1] + ")", null);
    }

    static boolean isOurs(Uri u) {
        Uri home = Uri.parse(HOME);
        return "https".equals(u.getScheme()) && home.getHost().equals(u.getHost())
                && u.getPath() != null && u.getPath().startsWith(home.getPath());
    }

    private class Client extends WebViewClient {
        @Override
        public boolean shouldOverrideUrlLoading(WebView v, WebResourceRequest r) {
            Uri u = r.getUrl();
            if (isOurs(u)) return false;
            // Everything else (phone numbers, vehicle photos) opens outside, so only our page can reach the bridge.
            String scheme = u.getScheme();
            if ("tel".equals(scheme)) open(new Intent(Intent.ACTION_DIAL, u));
            else if ("https".equals(scheme) || "http".equals(scheme)) open(new Intent(Intent.ACTION_VIEW, u));
            return true;
        }

        @Override
        public void onPageFinished(WebView v, String url) {
            if (!bridgeAtStart) web.evaluateJavascript(bridgeScript(), null); // older web views
            hideCover();
        }

        @Override
        public void onReceivedError(WebView v, WebResourceRequest r, WebResourceError e) {
            if (r.isForMainFrame()) showNoConnection();
        }

        @Override
        public void onReceivedHttpError(WebView v, WebResourceRequest r, WebResourceResponse e) {
            if (r.isForMainFrame()) showNoConnection();
        }

        @Override
        public boolean onRenderProcessGone(WebView v, RenderProcessGoneDetail d) {
            // Android can stop the page's process to free memory. Start it again instead of crashing.
            root.removeView(web);
            web.destroy();
            showCover();
            buildWeb();
            load();
            return true;
        }
    }

    private class Chrome extends WebChromeClient {
        @Override
        public boolean onJsConfirm(WebView v, String url, String msg, JsResult result) {
            dialog(msg, result).setNegativeButton(android.R.string.cancel, (d, w) -> result.cancel()).show();
            return true;
        }

        @Override
        public boolean onJsAlert(WebView v, String url, String msg, JsResult result) {
            dialog(msg, result).show();
            return true;
        }

        private AlertDialog.Builder dialog(String msg, JsResult result) {
            return new AlertDialog.Builder(MainActivity.this).setMessage(msg)
                    .setPositiveButton(android.R.string.ok, (d, w) -> result.confirm())
                    .setOnCancelListener(d -> result.cancel());
        }

        @Override
        public boolean onShowFileChooser(WebView v, ValueCallback<Uri[]> cb, FileChooserParams params) {
            if (fileCallback != null) fileCallback.onReceiveValue(null);
            fileCallback = cb;
            cameraFile = null;
            String[] types = params.getAcceptTypes();
            boolean photo = types.length > 0 && types[0].startsWith("image/");
            // Backup files are often stored without a proper type, so let the driver pick any file.
            Intent pick = new Intent(Intent.ACTION_GET_CONTENT).addCategory(Intent.CATEGORY_OPENABLE).setType(photo ? "image/*" : "*/*");
            Intent chooser = Intent.createChooser(pick, getString(photo ? R.string.choose_photo : R.string.choose_file));
            Intent camera = photo ? cameraIntent() : null;
            if (camera != null) chooser.putExtra(Intent.EXTRA_INITIAL_INTENTS, new Intent[]{camera});
            try {
                startActivityForResult(chooser, PICK_FILE);
            } catch (ActivityNotFoundException e) {
                fileCallback = null;
                toast(R.string.no_app);
                return false;
            }
            return true;
        }
    }

    private Intent cameraIntent() {
        Intent i = new Intent(MediaStore.ACTION_IMAGE_CAPTURE);
        if (i.resolveActivity(getPackageManager()) == null) return null;
        File dir = new File(getCacheDir(), "photos");
        dir.mkdirs();
        cameraFile = new File(dir, "vehicle.jpg");
        cameraFile.delete();
        Uri out = FileProvider.getUriForFile(this, getPackageName() + ".files", cameraFile);
        i.putExtra(MediaStore.EXTRA_OUTPUT, out);
        i.setClipData(ClipData.newRawUri("", out)); // carries the write permission through the chooser
        return i.addFlags(Intent.FLAG_GRANT_WRITE_URI_PERMISSION | Intent.FLAG_GRANT_READ_URI_PERMISSION);
    }

    @Override
    protected void onActivityResult(int request, int result, Intent data) {
        super.onActivityResult(request, result, data);
        if (request == PICK_FILE && fileCallback != null) {
            Uri picked = null;
            if (result == RESULT_OK) {
                if (data != null && data.getData() != null) picked = data.getData();
                else if (cameraFile != null && cameraFile.length() > 0) picked = FileProvider.getUriForFile(this, getPackageName() + ".files", cameraFile);
            }
            fileCallback.onReceiveValue(picked == null ? null : new Uri[]{picked});
            fileCallback = null;
        } else if (request == SAVE_FILE) {
            if (result == RESULT_OK && data != null && data.getData() != null && pendingSave != null) {
                try { write(data.getData(), pendingSave); } catch (IOException e) { toast(R.string.save_failed); }
            }
            pendingSave = null;
        }
    }

    // ---------- what the page can ask the phone to do (called off the main thread) ----------

    private class Bridge extends TripBridge {
        Bridge() { super(MainActivity.this); }

        /** The trip to open the fare form with, after "Add fare" on the floating buttons. Empty if none. */
        @JavascriptInterface
        public String tripToAdd() { return TripStore.takeToAdd(MainActivity.this); }

        /** { on, place, over, note, size, opacity }: the driver's choices, and what Android allows. */
        @JavascriptInterface
        public String tripTab() {
            org.json.JSONObject look = TripStore.look(MainActivity.this);
            return String.format(Locale.US, "{\"on\":%b,\"place\":%b,\"over\":%b,\"note\":%b,\"size\":%d,\"opacity\":%d}", TripStore.isOn(MainActivity.this),
                    TripService.hasLocation(MainActivity.this), Settings.canDrawOverlays(MainActivity.this),
                    NotificationManagerCompat.from(MainActivity.this).areNotificationsEnabled(), look.optInt("size"), look.optInt("opacity"));
        }

        /** Turns the floating buttons on or off. Turning on asks for what is missing. */
        @JavascriptInterface
        public void setTripTab(boolean on) {
            TripStore.setOn(MainActivity.this, on);
            runOnUiThread(() -> { if (on) askForTrips(); else tripsAllowed(); });
        }

        /** The phone's settings page for this app. */
        @JavascriptInterface
        public void appInfo() { runOnUiThread(MainActivity.this::openAppInfo); }

        /** Height of the status bar and navigation bar in CSS pixels, "top,bottom". */
        @JavascriptInterface
        public String insets() { return insets; }

        /** The page is laid out: take the splash away. */
        @JavascriptInterface
        public void ready() { runOnUiThread(MainActivity.this::hideCover); }

        /** White status bar icons when the page is dark at the top, dark icons otherwise. */
        @JavascriptInterface
        public void darkPage(boolean top, boolean bottom) {
            runOnUiThread(() -> {
                WindowInsetsControllerCompat c = WindowCompat.getInsetsController(getWindow(), root);
                c.setAppearanceLightStatusBars(!top);
                c.setAppearanceLightNavigationBars(!bottom);
            });
        }

        /** Opens the phone's share menu (WhatsApp, Viber, email...) with a bill. */
        @JavascriptInterface
        public void shareFile(String name, String mime, String base64) {
            try {
                File dir = new File(getCacheDir(), "bills");
                dir.mkdirs();
                File[] old = dir.listFiles();
                // Earlier bills may still be uploading in the other app, so only clear out yesterday's.
                if (old != null) for (File f : old) if (f.lastModified() < System.currentTimeMillis() - 86400000L) f.delete();
                File file = new File(dir, name.replaceAll("[^A-Za-z0-9 ._-]", "_"));
                try (OutputStream o = new FileOutputStream(file)) { o.write(Base64.decode(base64, Base64.DEFAULT)); }
                Uri u = FileProvider.getUriForFile(MainActivity.this, getPackageName() + ".files", file);
                Intent send = new Intent(Intent.ACTION_SEND).setType(mime).putExtra(Intent.EXTRA_STREAM, u)
                        .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
                send.setClipData(ClipData.newRawUri("", u)); // carries the read permission through the chooser
                runOnUiThread(() -> open(Intent.createChooser(send, null)));
            } catch (IOException | RuntimeException e) {
                runOnUiThread(() -> toast(R.string.share_failed));
            }
        }

        /** Saves an exported file to Downloads. */
        @JavascriptInterface
        public void saveFile(String name, String mime, String base64) {
            byte[] data = Base64.decode(base64, Base64.DEFAULT);
            if (Build.VERSION.SDK_INT >= 29) {
                ContentValues v = new ContentValues();
                v.put(MediaStore.MediaColumns.DISPLAY_NAME, name);
                v.put(MediaStore.MediaColumns.MIME_TYPE, mime);
                v.put(MediaStore.MediaColumns.RELATIVE_PATH, Environment.DIRECTORY_DOWNLOADS);
                Uri u = null;
                try {
                    u = getContentResolver().insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, v);
                    if (u == null) throw new IOException("no row");
                    write(u, data);
                    runOnUiThread(() -> Toast.makeText(MainActivity.this, getString(R.string.saved, name), Toast.LENGTH_LONG).show());
                    return;
                } catch (IOException | RuntimeException e) {
                    if (u != null) getContentResolver().delete(u, null, null);
                    // fall through and let the driver choose where to save
                }
            }
            runOnUiThread(() -> {
                pendingSave = data;
                try {
                    startActivityForResult(new Intent(Intent.ACTION_CREATE_DOCUMENT)
                            .addCategory(Intent.CATEGORY_OPENABLE).setType(mime).putExtra(Intent.EXTRA_TITLE, name), SAVE_FILE);
                } catch (ActivityNotFoundException e) {
                    toast(R.string.save_failed);
                }
            });
        }
    }

    // ---------- floating trip buttons ----------

    /** Tells the page to fetch trips and look at the permissions again. */
    void pushTrips() { web.evaluateJavascript(PUSH_TRIPS, null); }

    /** Location first (with notifications), then the switch that lets the buttons float over other apps. */
    private void askForTrips() {
        List<String> need = new ArrayList<>();
        if (!TripService.hasLocation(this)) Collections.addAll(need, Manifest.permission.ACCESS_FINE_LOCATION, Manifest.permission.ACCESS_COARSE_LOCATION);
        if (Build.VERSION.SDK_INT >= 33 && !NotificationManagerCompat.from(this).areNotificationsEnabled()) need.add(Manifest.permission.POST_NOTIFICATIONS);
        if (need.isEmpty()) askToFloat();
        else requestPermissions(need.toArray(new String[0]), ASK_TRIPS);
    }

    @Override
    public void onRequestPermissionsResult(int request, String[] permissions, int[] results) {
        super.onRequestPermissionsResult(request, permissions, results);
        if (request != ASK_TRIPS || results.length == 0) return;
        if (TripService.hasLocation(this)) askToFloat();
        // Android stops asking after two refusals. Its settings page is the only way left.
        else if (!shouldShowRequestPermissionRationale(Manifest.permission.ACCESS_FINE_LOCATION)) openAppInfo();
        tripsAllowed();
    }

    private void askToFloat() {
        tripsAllowed();
        if (!Settings.canDrawOverlays(this)) open(new Intent(Settings.ACTION_MANAGE_OVERLAY_PERMISSION, Uri.parse("package:" + getPackageName())));
    }

    private void openAppInfo() { open(new Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.parse("package:" + getPackageName()))); }

    private void tripsAllowed() {
        TripService.update(this);
        pushTrips();
    }

    @Override
    protected void onStart() {
        super.onStart();
        TripService.setCovered(true);
    }

    @Override
    protected void onStop() {
        super.onStop();
        TripService.setCovered(false);
    }

    @Override
    protected void onResume() {
        super.onResume();
        tripsAllowed(); // also after the phone's settings, a restart of the phone, or "Add fare"
    }

    private void write(Uri to, byte[] data) throws IOException {
        try (OutputStream o = getContentResolver().openOutputStream(to)) {
            if (o == null) throw new IOException("no stream");
            o.write(data);
        }
    }

    // ---------- back button ----------

    private void goBack() {
        // The page closes a pop-up or returns to Home first. On Home, leave the app but keep it ready.
        if (cover.getVisibility() == View.VISIBLE) { moveTaskToBack(true); return; }
        web.evaluateJavascript("!!(window.FFAndroid&&FFAndroid.back())", handled -> { if (!"true".equals(handled)) moveTaskToBack(true); });
    }

    @Override
    @SuppressLint("GestureBackNavigation") // newer versions use the callback registered in onCreate
    @SuppressWarnings("deprecation")
    public void onBackPressed() { goBack(); } // Android 12 and older

    // ---------- splash and "no connection" ----------

    private void buildCover() {
        cover = new LinearLayout(this);
        cover.setOrientation(LinearLayout.VERTICAL);
        cover.setGravity(Gravity.CENTER);
        cover.setBackgroundColor(getColor(R.color.teal));
        cover.setClickable(true);
        ImageView icon = new ImageView(this);
        icon.setImageResource(R.drawable.ic_foreground);
        cover.addView(icon, dp(192), dp(192));

        LinearLayout m = new LinearLayout(this);
        m.setOrientation(LinearLayout.VERTICAL);
        m.setGravity(Gravity.CENTER_HORIZONTAL);
        m.setPadding(dp(36), 0, dp(36), 0);
        m.addView(text(R.string.offline_title, 20, Typeface.BOLD));
        TextView body = text(R.string.offline_text, 14, Typeface.NORMAL);
        body.setPadding(0, dp(8), 0, dp(20));
        m.addView(body);
        Button b = new Button(this);
        b.setText(R.string.retry);
        b.setAllCaps(false);
        b.setTextColor(getColor(R.color.teal));
        b.setBackgroundTintList(android.content.res.ColorStateList.valueOf(getColor(R.color.gold)));
        b.setOnClickListener(v -> load());
        m.addView(b, new LinearLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, dp(52)));
        m.setVisibility(View.GONE);
        coverMessage = m;
        cover.addView(m);
        root.addView(cover, new FrameLayout.LayoutParams(-1, -1));
    }

    private TextView text(int res, int sp, int style) {
        TextView t = new TextView(this);
        t.setText(res);
        t.setTextSize(sp);
        t.setTextColor(Color.WHITE);
        t.setTypeface(null, style);
        t.setGravity(Gravity.CENTER);
        return t;
    }

    private void showCover() {
        cover.animate().cancel();
        cover.setAlpha(1);
        cover.setVisibility(View.VISIBLE);
    }

    private void hideCover() {
        if (loadFailed) return;
        cover.animate().alpha(0).setDuration(180).withEndAction(() -> { if (!loadFailed) cover.setVisibility(View.GONE); });
    }

    private void showNoConnection() {
        loadFailed = true;
        showCover();
        coverMessage.setVisibility(View.VISIBLE);
    }

    // ---------- small helpers ----------

    private int dp(int v) { return Math.round(v * getResources().getDisplayMetrics().density); }
    private void toast(int res) { Toast.makeText(this, res, Toast.LENGTH_LONG).show(); }
    private void open(Intent i) {
        try { startActivity(i); } catch (ActivityNotFoundException e) { toast(R.string.no_app); }
    }

    @Override
    protected void onDestroy() {
        if (live == this) live = null;
        root.removeView(web);
        web.destroy();
        super.onDestroy();
    }
}
