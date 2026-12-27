package mv.fareflow.app;

import android.content.Context;
import android.content.SharedPreferences;
import android.location.Location;

import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

import java.util.ArrayList;
import java.util.List;

/**
 * Trips logged with the Start and End buttons, kept on the phone until the web page has saved them.
 * A trip is { id, s, e, from, to }: start and end in ms, and places as { lat, lng, acc, p } where p is the name.
 */
final class TripStore {
    private static final long FIX_TIME = 30_000; // how long the end location may still arrive after End

    static final int MOST = 2; // trips that can run at the same time

    private TripStore() { }

    private static SharedPreferences prefs(Context c) { return c.getSharedPreferences("trips", Context.MODE_PRIVATE); }

    static boolean isOn(Context c) { return prefs(c).getBoolean("on", false); }
    static void setOn(Context c, boolean on) {
        if (!on) for (JSONObject t : running(c)) end(c, t.optString("id")); // without the buttons they could never be ended
        prefs(c).edit().putBoolean("on", on).apply();
    }

    static boolean isLeft(Context c) { return prefs(c).getBoolean("left", false); }
    static float height(Context c) { return prefs(c).getFloat("y", 0.25f); }
    static void setSpot(Context c, boolean left, float y) { prefs(c).edit().putBoolean("left", left).putFloat("y", y).apply(); }

    /** How the buttons look: colours of the app's theme, and the driver's size and opacity in percent. */
    static JSONObject look(Context c) {
        JSONObject l = new JSONObject();
        try {
            l.put("brand", "#0f3d3e").put("deep", "#06201f").put("accent", "#f2b84b").put("size", 100).put("opacity", 100);
            merge(l, new JSONObject(prefs(c).getString("look", "{}")));
        } catch (JSONException e) { /* the usual look */ }
        return l;
    }

    /** Takes any part of a look. False if nothing changed. */
    static synchronized boolean setLook(Context c, String json) {
        try {
            JSONObject l = look(c);
            String before = l.toString();
            merge(l, new JSONObject(json));
            if (l.toString().equals(before)) return false;
            prefs(c).edit().putString("look", l.toString()).apply();
            return true;
        } catch (JSONException e) { return false; }
    }

    private static void merge(JSONObject to, JSONObject from) throws JSONException {
        for (String k : new String[]{"brand", "deep", "accent"}) if (from.optString(k).matches("#[0-9a-fA-F]{6}")) to.put(k, from.getString(k));
        if (from.has("size")) to.put("size", Math.max(70, Math.min(140, from.getInt("size"))));
        if (from.has("opacity")) to.put("opacity", Math.max(30, Math.min(100, from.getInt("opacity")))); // always findable
    }

    /** The trip the driver tapped "Add fare" on, until the page asks for it. */
    static void setToAdd(Context c, String id) { prefs(c).edit().putString("add", id).apply(); }
    static synchronized String takeToAdd(Context c) {
        String id = prefs(c).getString("add", "");
        if (!id.isEmpty()) prefs(c).edit().remove("add").apply();
        return id;
    }

    static void setPlaces(Context c, String json) { prefs(c).edit().putString("places", json).apply(); }

    private static String device(Context c) {
        String d = prefs(c).getString("dev", null);
        if (d == null) prefs(c).edit().putString("dev", d = newId()).apply();
        return d;
    }

    private static String newId() {
        return Long.toString(System.currentTimeMillis(), 36) + Long.toString((long) (Math.random() * 60466175), 36);
    }

    private static JSONArray list(Context c) {
        try { return new JSONArray(prefs(c).getString("list", "[]")); } catch (JSONException e) { return new JSONArray(); }
    }

    private static void save(Context c, JSONArray a) { prefs(c).edit().putString("list", a.toString()).commit(); }

    private static JSONObject find(JSONArray a, String id) {
        for (int i = 0; i < a.length(); i++) if (a.optJSONObject(i).optString("id").equals(id)) return a.optJSONObject(i);
        return null;
    }

    static synchronized JSONObject get(Context c, String id) { return find(list(c), id); }

    /** Trips under way, the one started first comes first. */
    static synchronized List<JSONObject> running(Context c) {
        JSONArray a = list(c);
        List<JSONObject> r = new ArrayList<>();
        for (int i = 0; i < a.length(); i++) if (!a.optJSONObject(i).has("e")) r.add(a.optJSONObject(i));
        return r;
    }

    static synchronized String start(Context c) {
        try {
            JSONArray a = list(c);
            JSONObject t = new JSONObject().put("id", newId()).put("s", System.currentTimeMillis());
            save(c, a.put(t));
            return t.getString("id");
        } catch (JSONException e) { throw new IllegalStateException(e); }
    }

    static synchronized void end(Context c, String id) {
        try {
            JSONArray a = list(c);
            JSONObject t = find(a, id);
            if (t == null) return;
            t.put("e", System.currentTimeMillis());
            save(c, a);
        } catch (JSONException e) { throw new IllegalStateException(e); }
    }

    /** Undo after End: the trip runs again. */
    static synchronized void resume(Context c, String id) {
        JSONArray a = list(c);
        JSONObject t = find(a, id);
        if (t == null) return;
        t.remove("e");
        t.remove("to");
        save(c, a);
    }

    /** key is "from" or "to". */
    static synchronized void setPlace(Context c, String id, String key, Location l) {
        try {
            JSONArray a = list(c);
            JSONObject t = find(a, id);
            if (t == null || (key.equals("to") && !t.has("e"))) return; // undone, or deleted in the app
            JSONObject p = new JSONObject().put("lat", round(l.getLatitude())).put("lng", round(l.getLongitude())).put("acc", Math.round(l.getAccuracy()));
            String name = nameOf(c, l);
            if (name != null) p.put("p", name);
            t.put(key, p);
            save(c, a);
        } catch (JSONException e) { throw new IllegalStateException(e); }
    }

    private static double round(double v) { return Math.round(v * 1e5) / 1e5; } // about a metre

    static synchronized void remove(Context c, String id) {
        JSONArray a = list(c), keep = new JSONArray();
        for (int i = 0; i < a.length(); i++) if (!a.optJSONObject(i).optString("id").equals(id)) keep.put(a.optJSONObject(i));
        save(c, keep);
    }

    /** For the page. "wait" marks a finished trip whose end location may still come: the page leaves it here for now. */
    static synchronized String forPage(Context c) {
        try {
            JSONArray a = list(c);
            for (int i = 0; i < a.length(); i++) {
                JSONObject t = a.getJSONObject(i);
                if (t.has("e") && System.currentTimeMillis() - t.getLong("e") < FIX_TIME) t.put("wait", true);
            }
            return new JSONObject().put("dev", device(c)).put("trips", a).toString();
        } catch (JSONException e) { throw new IllegalStateException(e); }
    }

    /** Nearest place the page told us about: spots the driver corrected come first, then the built-in ones. */
    private static String nameOf(Context c, Location l) {
        try {
            JSONArray places = new JSONArray(prefs(c).getString("places", "[]"));
            String best = null;
            boolean bestOwn = false;
            float bestD = 0;
            float[] d = new float[1];
            for (int i = 0; i < places.length(); i++) {
                JSONObject p = places.getJSONObject(i);
                boolean own = p.optBoolean("own");
                Location.distanceBetween(l.getLatitude(), l.getLongitude(), p.getDouble("lat"), p.getDouble("lng"), d);
                if (d[0] > p.getDouble("r") || (bestOwn && !own)) continue;
                if (best == null || (own && !bestOwn) || d[0] < bestD) { best = p.getString("p"); bestOwn = own; bestD = d[0]; }
            }
            return best;
        } catch (JSONException e) { return null; }
    }
}
