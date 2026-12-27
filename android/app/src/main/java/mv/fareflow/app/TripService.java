package mv.fareflow.app;

import android.Manifest;
import android.annotation.SuppressLint;
import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.content.pm.ServiceInfo;
import android.content.res.Configuration;
import android.graphics.Color;
import android.graphics.PixelFormat;
import android.graphics.Typeface;
import android.graphics.drawable.GradientDrawable;
import android.location.Location;
import android.location.LocationManager;
import android.net.Uri;
import android.os.Build;
import android.os.Handler;
import android.os.IBinder;
import android.os.Looper;
import android.os.SystemClock;
import android.provider.Settings;
import android.text.format.DateFormat;
import android.view.Gravity;
import android.view.MotionEvent;
import android.view.View;
import android.view.ViewConfiguration;
import android.view.WindowManager;
import android.webkit.RenderProcessGoneDetail;
import android.webkit.WebResourceRequest;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.Button;
import android.widget.LinearLayout;
import android.widget.TextView;

import androidx.core.app.NotificationCompat;
import androidx.core.app.ServiceCompat;
import androidx.core.content.ContextCompat;
import androidx.core.location.LocationListenerCompat;
import androidx.core.location.LocationManagerCompat;
import androidx.core.location.LocationRequestCompat;

import org.json.JSONObject;

import java.util.ArrayList;
import java.util.Date;
import java.util.List;

/**
 * The floating Start and End buttons, and the same buttons in a notification. Two trips can run at the same time.
 * Runs as a foreground service of type location, so it can read the location while another app is in front.
 * It must be started while FareFlow is on screen: Android refuses the location otherwise.
 */
public class TripService extends Service {
    private static final String START = "start", END = "end", OFF = "off", CHANNEL = "trip";
    private static final int NOTE = 1;
    private static final long FIX_TIME = 25_000, HIDDEN_TIME = 45_000, DOUBLE_TAP = 1_000;

    private static TripService live;

    private final Handler main = new Handler(Looper.getMainLooper());
    private WindowManager windows;
    private LinearLayout tab, snack;
    private WindowManager.LayoutParams tabAt;
    private Button startButton, endButton, secondEndButton;
    private long tappedAt;
    private int brand, deep, accent; // from the app's theme
    private float size = 1; // of the tab only: the pop-up must stay readable
    private TextView status, snackText;
    private final List<Runnable> locating = new ArrayList<>();
    private boolean small;
    private String snackTrip;
    private WebView hidden; // saves trips to the driver's account while FareFlow is closed

    // ---------- called by MainActivity ----------

    static boolean hasLocation(Context c) { return ContextCompat.checkSelfPermission(c, Manifest.permission.ACCESS_FINE_LOCATION) == PackageManager.PERMISSION_GRANTED; }

    /** Turns the buttons on or off to match the driver's choice. Call it only while FareFlow is on screen. */
    static void update(Context c) {
        if (TripStore.isOn(c) && hasLocation(c)) ContextCompat.startForegroundService(c, new Intent(c, TripService.class));
        else c.stopService(new Intent(c, TripService.class));
    }

    /** FareFlow is opening: two copies of the page must not write to the same storage. */
    static void closeHiddenPage() { if (live != null) live.closeHidden(); }

    private static boolean covered; // FareFlow itself is on screen

    /** The buttons step aside inside FareFlow, where they would cover the form. The notification still has them. */
    static void setCovered(boolean on) {
        covered = on;
        if (live != null && live.tab != null) live.tab.setVisibility(on ? View.GONE : View.VISIBLE);
    }

    /** The driver picked another theme, size or opacity. Can be called from any thread. */
    static void lookChanged() { new Handler(Looper.getMainLooper()).post(() -> { if (live != null) live.applyLook(); }); }

    // ---------- service ----------

    @Override
    public IBinder onBind(Intent i) { return null; }

    @Override
    public void onCreate() {
        super.onCreate();
        live = this;
        windows = getSystemService(WindowManager.class);
        readLook();
        if (Build.VERSION.SDK_INT >= 26) {
            NotificationChannel ch = new NotificationChannel(CHANNEL, getString(R.string.trip_channel), NotificationManager.IMPORTANCE_LOW);
            ch.setShowBadge(false);
            getSystemService(NotificationManager.class).createNotificationChannel(ch);
        }
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        try {
            ServiceCompat.startForeground(this, NOTE, notification(), Build.VERSION.SDK_INT >= 29 ? ServiceInfo.FOREGROUND_SERVICE_TYPE_LOCATION : 0);
        } catch (RuntimeException e) {
            // Android restarted us in the background, or location was switched off. The buttons return when FareFlow is opened.
            stopSelf();
            return START_NOT_STICKY;
        }
        String action = intent == null ? null : intent.getAction();
        if (START.equals(action)) startTrip();
        else if (END.equals(action) && intent.getData() != null) endTrip(intent.getData().getSchemeSpecificPart());
        else if (OFF.equals(action)) {
            TripStore.setOn(this, false);
            if (MainActivity.live != null) MainActivity.live.pushTrips();
            stopSelf();
            return START_NOT_STICKY;
        }
        showTab();
        draw();
        return START_STICKY;
    }

    @Override
    public void onConfigurationChanged(Configuration c) {
        super.onConfigurationChanged(c);
        placeTab();
    }

    @Override
    public void onDestroy() {
        main.removeCallbacksAndMessages(null);
        for (Runnable stop : new ArrayList<>(locating)) stop.run();
        closeSnack();
        if (tab != null) windows.removeView(tab);
        tab = null;
        closeHidden();
        live = null;
        super.onDestroy();
    }

    // ---------- trips ----------

    private void startTrip() {
        if (TripStore.running(this).size() >= TripStore.MOST) return;
        String id = TripStore.start(this);
        locate(id, "from");
        showSnack(id, 8000);
        changed();
    }

    private void endTrip(String id) {
        JSONObject t = TripStore.get(this, id);
        if (t == null || t.has("e")) return; // tapped on an old notification
        TripStore.end(this, id);
        locate(id, "to");
        showSnack(id, 15000);
        changed();
        main.postDelayed(this::sendToPage, 31_000); // the end location is final by now
    }

    private void changed() { draw(); sendToPage(); }

    /** Listens to every location source for a short while and keeps the most exact answer. */
    private void locate(String id, String key) {
        LocationManager lm = getSystemService(LocationManager.class);
        Location[] best = new Location[1];
        LocationListenerCompat[] listener = new LocationListenerCompat[1];
        Runnable[] stop = new Runnable[1];
        stop[0] = () -> { lm.removeUpdates(listener[0]); locating.remove(stop[0]); };
        listener[0] = l -> {
            // Android may first repeat an older location, from before the car got here.
            boolean old = SystemClock.elapsedRealtimeNanos() - l.getElapsedRealtimeNanos() > 5_000_000_000L;
            if (old || (best[0] != null && best[0].getAccuracy() <= l.getAccuracy())) return;
            best[0] = l;
            TripStore.setPlace(this, id, key, l);
            if (l.getAccuracy() <= 25) stop[0].run();
            changed();
        };
        LocationRequestCompat request = new LocationRequestCompat.Builder(1000).setQuality(LocationRequestCompat.QUALITY_HIGH_ACCURACY).build();
        for (String source : lm.getProviders(true)) {
            if (LocationManager.PASSIVE_PROVIDER.equals(source)) continue;
            try {
                LocationManagerCompat.requestLocationUpdates(lm, source, request, listener[0], Looper.getMainLooper());
            } catch (SecurityException e) { /* location was switched off: the trip still has its times */ }
        }
        locating.add(stop[0]);
        main.postDelayed(stop[0], FIX_TIME);
    }

    // ---------- handing trips to the page ----------

    private void sendToPage() {
        if (MainActivity.live != null) { MainActivity.live.pushTrips(); return; }
        main.removeCallbacks(closeHidden);
        if (hidden == null) openHidden();
        else hidden.evaluateJavascript(MainActivity.PUSH_TRIPS, null);
        main.postDelayed(closeHidden, HIDDEN_TIME);
    }

    private final Runnable closeHidden = this::closeHidden;

    /** FareFlow is closed, so open its page out of sight. It signs in and syncs the way it always does. */
    private void openHidden() {
        try { hidden = new WebView(this); } catch (RuntimeException e) { return; } // the web view is being updated: the trip waits on the phone
        MainActivity.setUp(hidden);
        hidden.addJavascriptInterface(new TripBridge(this), "FareFlowAndroid");
        hidden.setWebViewClient(new WebViewClient() {
            @Override
            public boolean shouldOverrideUrlLoading(WebView v, WebResourceRequest r) { return !MainActivity.isOurs(r.getUrl()); }

            @Override
            public boolean onRenderProcessGone(WebView v, RenderProcessGoneDetail d) {
                if (v == hidden) closeHidden();
                return true;
            }
        });
        hidden.loadUrl(MainActivity.HOME);
    }

    private void closeHidden() {
        main.removeCallbacks(closeHidden);
        if (hidden == null) return;
        hidden.destroy();
        hidden = null;
    }

    // ---------- notification ----------

    private Notification notification() {
        List<JSONObject> on = TripStore.running(this);
        int n = on.size();
        String text = n == 0 ? getString(R.string.trip_ready_text) : n == 1 ? line(on.get(0)) : "1: " + line(on.get(0)) + "\n2: " + line(on.get(1));
        NotificationCompat.Builder b = new NotificationCompat.Builder(this, CHANNEL)
                .setSmallIcon(R.drawable.ic_trip)
                .setColor(brand)
                .setContentTitle(getString(n == 0 ? R.string.trip_ready : n == 1 ? R.string.trip_running : R.string.trip_running_two))
                .setContentText(text)
                .setStyle(new NotificationCompat.BigTextStyle().bigText(text))
                .setContentIntent(PendingIntent.getActivity(this, 0, new Intent(this, MainActivity.class), PendingIntent.FLAG_IMMUTABLE))
                .setForegroundServiceBehavior(NotificationCompat.FOREGROUND_SERVICE_IMMEDIATE)
                .setOngoing(true).setSilent(true).setShowWhen(n == 1);
        for (int i = 0; i < n; i++) b.addAction(0, endText(i, n), action(END, on.get(i).optString("id")));
        if (n < TripStore.MOST) b.addAction(0, getString(n == 0 ? R.string.start : R.string.start_second), action(START, ""));
        if (n == 0) b.addAction(0, getString(R.string.turn_off), action(OFF, ""));
        if (n == 1) b.setWhen(on.get(0).optLong("s")).setUsesChronometer(true);
        return b.build();
    }

    /** "End", or "End 1" and "End 2" while two trips run. */
    private String endText(int i, int n) { return n < 2 ? getString(R.string.end) : getString(R.string.end_number, i + 1); }

    private PendingIntent action(String a, String trip) {
        Intent i = new Intent(this, TripService.class).setAction(a).setData(Uri.fromParts("trip", trip, null));
        return Build.VERSION.SDK_INT >= 26 ? PendingIntent.getForegroundService(this, 0, i, PendingIntent.FLAG_IMMUTABLE)
                : PendingIntent.getService(this, 0, i, PendingIntent.FLAG_IMMUTABLE);
    }

    // ---------- floating tab ----------

    private void readLook() {
        JSONObject l = TripStore.look(this);
        brand = Color.parseColor(l.optString("brand"));
        deep = Color.parseColor(l.optString("deep"));
        accent = Color.parseColor(l.optString("accent"));
        size = l.optInt("size") / 100f;
    }

    private void applyLook() {
        readLook();
        if (tab != null) windows.removeView(tab);
        tab = null;
        showTab();
        draw();
    }

    private void showTab() {
        if (tab != null || !Settings.canDrawOverlays(this)) return;
        tab = column();
        tab.setPadding(sized(8), 0, sized(8), sized(10));
        tab.setAlpha(TripStore.look(this).optInt("opacity") / 100f);
        View grip = new View(this);
        grip.setBackground(round(0x70FFFFFF, 2));
        LinearLayout handle = new LinearLayout(this);
        handle.setGravity(Gravity.CENTER);
        handle.setMinimumHeight(Math.max(dp(30), sized(30))); // never too thin to grab
        handle.addView(grip, sized(30), dp(4));
        handle.setContentDescription(getString(R.string.trip_handle));
        startButton = button(R.string.start, accent, 0xFF2A1D00);
        endButton = button(R.string.end, getColor(R.color.red), Color.WHITE);
        secondEndButton = button(R.string.end, getColor(R.color.red), Color.WHITE);
        for (Button b : new Button[]{endButton, secondEndButton}) b.setTextSize(16 * size);
        startButton.setOnClickListener(v -> { if (!doubleTap()) startTrip(); });
        endButton.setOnClickListener(v -> endNumber(0));
        secondEndButton.setOnClickListener(v -> endNumber(1));
        status = label(12, Typeface.BOLD);
        status.setTextSize(12 * size);
        status.setGravity(Gravity.CENTER);
        tab.addView(handle, -1, -2);
        for (Button b : new Button[]{startButton, endButton, secondEndButton}) {
            LinearLayout.LayoutParams p = new LinearLayout.LayoutParams(-1, sized(54));
            p.bottomMargin = sized(6);
            tab.addView(b, p);
        }
        tab.addView(status, -1, -2);
        View.OnTouchListener drag = new Drag();
        handle.setOnTouchListener(drag);
        handle.setOnClickListener(v -> { small = !small; draw(); });
        status.setOnTouchListener(drag);
        tabAt = window(sized(92));
        tab.setVisibility(covered ? View.GONE : View.VISIBLE);
        windows.addView(tab, tabAt);
        placeTab();
    }

    private void endNumber(int i) {
        List<JSONObject> on = TripStore.running(this);
        if (i < on.size() && !doubleTap()) endTrip(on.get(i).optString("id"));
    }

    /** The buttons change place after a tap, so a second tap right after it would hit a different one. */
    private boolean doubleTap() {
        long now = SystemClock.elapsedRealtime();
        if (now - tappedAt < DOUBLE_TAP) return true;
        tappedAt = now;
        return false;
    }

    private void placeTab() {
        if (tab == null) return;
        boolean left = TripStore.isLeft(this);
        tabAt.gravity = Gravity.TOP | (left ? Gravity.LEFT : Gravity.RIGHT);
        tabAt.y = Math.round(TripStore.height(this) * getResources().getDisplayMetrics().heightPixels);
        float r = sized(20);
        GradientDrawable g = new GradientDrawable();
        g.setColor(brand);
        g.setStroke(dp(1), 0x40FFFFFF); // keeps its edge on dark maps
        g.setCornerRadii(left ? new float[]{0, 0, r, r, r, r, 0, 0} : new float[]{r, r, 0, 0, 0, 0, r, r});
        tab.setBackground(g);
        windows.updateViewLayout(tab, tabAt);
    }

    /** Drag up and down, or across to the other side of the screen. */
    private class Drag implements View.OnTouchListener {
        private float downY, startAt;
        private boolean moved;

        @Override
        @SuppressLint("ClickableViewAccessibility") // performClick is called below
        public boolean onTouch(View v, MotionEvent e) {
            int h = getResources().getDisplayMetrics().heightPixels, w = getResources().getDisplayMetrics().widthPixels;
            if (e.getAction() == MotionEvent.ACTION_DOWN) { downY = e.getRawY(); startAt = tabAt.y; moved = false; }
            else if (e.getAction() == MotionEvent.ACTION_MOVE) {
                float dy = e.getRawY() - downY;
                boolean left = e.getRawX() < w / 2f;
                if (!moved && Math.abs(dy) < ViewConfiguration.get(TripService.this).getScaledTouchSlop() && left == TripStore.isLeft(TripService.this)) return true;
                moved = true;
                float y = Math.max(0, Math.min(startAt + dy, h - tab.getHeight()));
                TripStore.setSpot(TripService.this, left, y / h);
                placeTab();
            } else if (e.getAction() == MotionEvent.ACTION_UP && !moved) v.performClick();
            return true;
        }
    }

    private final Runnable tick = this::draw;

    /** Makes the tab, the pop-up and the notification match the trips under way. */
    private void draw() {
        List<JSONObject> on = TripStore.running(this);
        int n = on.size();
        main.removeCallbacks(tick);
        if (n > 0) main.postDelayed(tick, 20_000);
        if (tab != null) {
            // small: only what the driver needs next
            startButton.setVisibility(n == TripStore.MOST || (small && n > 0) ? View.GONE : View.VISIBLE);
            startButton.setText(n == 0 ? R.string.start : R.string.start_second);
            startButton.setTextSize((n == 0 ? 16 : 14) * size);
            endButton.setVisibility(small && n == 0 ? View.GONE : View.VISIBLE);
            endButton.setText(endText(0, n));
            endButton.setEnabled(n > 0);
            endButton.setTextColor(n > 0 ? Color.WHITE : 0x80FFFFFF);
            endButton.setBackground(round(n > 0 ? getColor(R.color.red) : 0x1CFFFFFF, 14));
            secondEndButton.setVisibility(n == 2 ? View.VISIBLE : View.GONE);
            secondEndButton.setText(endText(1, n));
            long now = System.currentTimeMillis();
            String from = n == 1 ? place(on.get(0), "from") : null;
            status.setText(n == 0 ? getString(R.string.trip_tab_ready)
                    : n == 1 ? minutes(on.get(0).optLong("s"), now) + (from == null ? "" : "\n" + getString(R.string.trip_from, from))
                    : "1: " + minutes(on.get(0).optLong("s"), now) + "\n2: " + minutes(on.get(1).optLong("s"), now));
        }
        drawSnack();
        getSystemService(NotificationManager.class).notify(NOTE, notification());
    }

    // ---------- pop-up after Start and End ----------

    private void showSnack(String id, long time) {
        closeSnack();
        if (!Settings.canDrawOverlays(this)) return;
        snackTrip = id;
        boolean ended = TripStore.get(this, id).has("e");
        snack = column();
        snack.setPadding(dp(16), dp(12), dp(12), dp(12));
        snack.setBackground(round(deep, 16));
        snackText = label(15, Typeface.NORMAL);
        snack.addView(snackText, -1, -2);
        LinearLayout row = new LinearLayout(this);
        row.setPadding(0, dp(10), 0, 0);
        Button undo = button(R.string.undo, 0x33FFFFFF, Color.WHITE);
        undo.setOnClickListener(v -> {
            if (ended) TripStore.resume(this, id); else TripStore.remove(this, id);
            closeSnack();
            changed();
        });
        row.addView(undo, rowItem());
        if (ended) {
            Button later = button(R.string.later, 0x33FFFFFF, Color.WHITE);
            later.setOnClickListener(v -> closeSnack());
            row.addView(later, rowItem());
            Button add = button(R.string.add_fare, accent, 0xFF2A1D00);
            add.setOnClickListener(v -> addFare(id));
            row.addView(add, rowItem());
        }
        snack.addView(row, -1, -2);
        int w = Math.min(getResources().getDisplayMetrics().widthPixels - dp(24), dp(440));
        WindowManager.LayoutParams p = window(w);
        p.gravity = Gravity.TOP | Gravity.CENTER_HORIZONTAL;
        p.y = dp(12);
        windows.addView(snack, p);
        drawSnack();
        main.postDelayed(closeSnack, time);
    }

    private LinearLayout.LayoutParams rowItem() {
        LinearLayout.LayoutParams p = new LinearLayout.LayoutParams(0, dp(46), 1);
        p.setMarginEnd(dp(6));
        return p;
    }

    private void drawSnack() {
        if (snack == null) return;
        JSONObject t = TripStore.get(this, snackTrip);
        if (t == null) return; // the page has it already: keep the last text
        List<JSONObject> on = TripStore.running(this);
        boolean second = on.size() == 2 && on.get(1).optString("id").equals(snackTrip);
        snackText.setText(t.has("e") ? getString(R.string.trip_logged, minutes(t.optLong("s"), t.optLong("e"))) + "\n" + line(t)
                + (on.isEmpty() ? "" : "\n" + getString(R.string.trip_other_running))
                : getString(second ? R.string.trip_started_second : R.string.trip_started) + "\n" + line(t));
    }

    private final Runnable closeSnack = this::closeSnack;

    private void closeSnack() {
        main.removeCallbacks(closeSnack);
        if (snack != null) windows.removeView(snack);
        snack = null;
    }

    private void addFare(String id) {
        closeSnack();
        TripStore.setToAdd(this, id);
        startActivity(new Intent(this, MainActivity.class).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK));
    }

    // ---------- small helpers ----------

    /** "4:12 PM – 4:31 PM, Malé to T 1", with whatever is known so far. */
    private String line(JSONObject t) {
        String from = place(t, "from"), to = place(t, "to"), s = time(t.optLong("s"));
        if (!t.has("e")) return from == null ? getString(R.string.trip_since, s) : getString(R.string.trip_since_from, s, from);
        s += " – " + time(t.optLong("e"));
        if (from != null && to != null) s += "\n" + getString(R.string.trip_from_to, from, to);
        return s;
    }

    private static String place(JSONObject t, String key) {
        JSONObject p = t == null ? null : t.optJSONObject(key);
        return p == null || !p.has("p") ? null : p.optString("p");
    }

    private String time(long ms) { return DateFormat.getTimeFormat(this).format(new Date(ms)); }

    private String minutes(long from, long to) {
        long m = Math.round((to - from) / 60000d);
        return m < 60 ? getString(R.string.minutes, m) : getString(R.string.hours, m / 60, m % 60);
    }

    private WindowManager.LayoutParams window(int width) {
        @SuppressWarnings("deprecation") int type = Build.VERSION.SDK_INT >= 26 ? WindowManager.LayoutParams.TYPE_APPLICATION_OVERLAY : WindowManager.LayoutParams.TYPE_PHONE;
        return new WindowManager.LayoutParams(width, -2, type,
                WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE | WindowManager.LayoutParams.FLAG_NOT_TOUCH_MODAL, PixelFormat.TRANSLUCENT);
    }

    private LinearLayout column() {
        LinearLayout l = new LinearLayout(this);
        l.setOrientation(LinearLayout.VERTICAL);
        return l;
    }

    private TextView label(int sp, int style) {
        TextView t = new TextView(this);
        t.setTextSize(sp);
        t.setTextColor(Color.WHITE);
        t.setTypeface(null, style);
        return t;
    }

    private Button button(int text, int color, int textColor) {
        Button b = new Button(this);
        b.setText(text);
        b.setAllCaps(false);
        b.setTextSize(16);
        b.setTypeface(null, Typeface.BOLD);
        b.setTextColor(textColor);
        b.setPadding(0, 0, 0, 0);
        b.setMinWidth(0);
        b.setMinimumWidth(0);
        b.setStateListAnimator(null);
        b.setBackground(round(color, 14));
        return b;
    }

    private GradientDrawable round(int color, int radius) {
        GradientDrawable g = new GradientDrawable();
        g.setColor(color);
        g.setCornerRadius(dp(radius));
        return g;
    }

    /** dp for the tab, in the size the driver chose. */
    private int sized(int v) { return Math.round(dp(v) * size); }

    private int dp(int v) { return Math.round(v * getResources().getDisplayMetrics().density); }
}
