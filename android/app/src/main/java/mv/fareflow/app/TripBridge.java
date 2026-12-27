package mv.fareflow.app;

import android.content.Context;
import android.webkit.JavascriptInterface;

import org.json.JSONArray;
import org.json.JSONException;

/** What the page can ask about trips (called off the main thread). See trips.js. */
class TripBridge {
    private final Context app;

    TripBridge(Context c) { app = c.getApplicationContext(); }

    /** { dev, trips } : trips the page has not taken over yet. */
    @JavascriptInterface
    public String trips() { return TripStore.forPage(app); }

    /** The page has saved (or deleted) these trips. */
    @JavascriptInterface
    public void tripsTaken(String ids) {
        try {
            JSONArray a = new JSONArray(ids);
            for (int i = 0; i < a.length(); i++) TripStore.remove(app, a.getString(i));
        } catch (JSONException e) { /* not from our page */ }
    }

    /** Known places: [{ p, lat, lng, r, own }], r in metres. */
    @JavascriptInterface
    public void setPlaces(String json) { TripStore.setPlaces(app, json); }

    /** Any of { brand, deep, accent, size, opacity }: colours as #rrggbb, the rest in percent. */
    @JavascriptInterface
    public void setTripLook(String json) { if (TripStore.setLook(app, json)) TripService.lookChanged(); }
}
