package yt.picolas.ghost.androidapp;

import android.content.Context;
import android.net.Uri;
import android.os.FileObserver;
import android.os.Handler;
import android.os.Looper;
import android.os.SystemClock;
import android.view.View;
import android.webkit.RenderProcessGoneDetail;
import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.IOException;
import java.io.InputStream;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.StandardCopyOption;
import java.util.regex.Pattern;
import org.json.JSONObject;
import org.json.JSONTokener;

final class DuckLocal {
    private static final String HOME = "https://duck.ai/";
    private static final Pattern REQUEST = Pattern.compile("[a-f0-9-]{36}\\.request");
    private final Context context;
    private final Handler handler = new Handler(Looper.getMainLooper());
    private final File directory;
    private final FileObserver watcher;
    private final String script;
    private WebView web;
    private File active;
    private String command;
    private long deadline;
    private boolean closed;

    @SuppressWarnings("deprecation")
    DuckLocal(Context context) throws IOException {
        this.context = context.getApplicationContext();
        try (InputStream asset = context.getAssets().open("duck-local.js");
                ByteArrayOutputStream data = new ByteArrayOutputStream()) {
            byte[] buffer = new byte[4096];
            for (int n; (n = asset.read(buffer)) > 0;) data.write(buffer, 0, n);
            script = data.toString("UTF-8");
        }
        directory = Files.createTempDirectory(context.getCacheDir().toPath(), "ghost-duck-").toFile();
        watcher = new FileObserver(directory.getAbsolutePath(), FileObserver.MOVED_TO) {
            @Override public void onEvent(int event, String filename) {
                if (filename != null && REQUEST.matcher(filename).matches()) {
                    handler.post(() -> accept(new File(directory, filename)));
                }
            }
        };
        watcher.startWatching();
    }

    String directory() { return directory.getAbsolutePath(); }

    private void accept(File request) {
        if (closed || !request.isFile()) return;
        if (active != null) {
            reply(request, error("Duck.ai está respondiendo otra consulta. Probá nuevamente en unos segundos.", 429));
            return;
        }
        try {
            if (request.length() > 32768) throw new IllegalArgumentException();
            JSONObject work = new JSONObject(new String(Files.readAllBytes(request.toPath()), StandardCharsets.UTF_8));
            String question = work.getString("question");
            String model = work.getString("model");
            String label = work.getString("label");
            String pickerLabel = work.optString("pickerLabel", label);
            int timeout = work.getInt("timeout");
            if (question.isEmpty() || question.length() > 10000 || !model.matches("[a-zA-Z0-9._/-]{1,140}")
                    || label.isEmpty() || label.length() > 120 || pickerLabel.isEmpty() || pickerLabel.length() > 120 || timeout < 2000 || timeout > 55000) {
                throw new IllegalArgumentException();
            }
            active = request;
            deadline = SystemClock.elapsedRealtime() + timeout;
            command = script + "\nJSON.stringify(window.ghostDuckLocal(" + JSONObject.quote(model) + ","
                + JSONObject.quote(label) + "," + JSONObject.quote(pickerLabel) + "," + JSONObject.quote(question) + "));";
            web = createWebView(context);
            web.setWebViewClient(new DuckNavigation() {
                @Override public void onPageFinished(WebView view, String address) {
                    if (active != request || web != view) return;
                    handler.removeCallbacks(poll);
                    handler.post(poll);
                }

                @Override public void onReceivedError(WebView view, WebResourceRequest resource, WebResourceError error) {
                    if (resource.isForMainFrame() && web == view && active == request) {
                        finish(DuckLocal.error("Duck.ai no pudo abrirse en el celular.", 502));
                    }
                }

                @Override public void onReceivedHttpError(WebView view, WebResourceRequest resource, WebResourceResponse response) {
                    if (!resource.isForMainFrame() || web != view || active != request) return;
                    int status = response.getStatusCode();
                    String message = status == 429 ? "Duck.ai alcanzó el límite de consultas."
                        : "Duck.ai no pudo abrirse. Revisá el aviso desde el Panel.";
                    finish(error(message, status));
                }

                @Override public boolean onRenderProcessGone(WebView view, RenderProcessGoneDetail detail) {
                    if (web == view && active == request) finish(error("Android cerró el navegador de Duck.ai.", 503));
                    return true;
                }
            });
            int width = context.getResources().getDisplayMetrics().widthPixels;
            int height = context.getResources().getDisplayMetrics().heightPixels;
            web.measure(View.MeasureSpec.makeMeasureSpec(width, View.MeasureSpec.EXACTLY),
                View.MeasureSpec.makeMeasureSpec(height, View.MeasureSpec.EXACTLY));
            web.layout(0, 0, width, height);
            web.loadUrl(HOME);
            handler.postDelayed(poll, 1000);
        } catch (Exception error) {
            JSONObject failure = error("No se pudo iniciar Duck.ai en el celular.", 503);
            if (active == request) finish(failure);
            else reply(request, failure);
        }
    }

    private final Runnable poll = this::pollPage;

    private void pollPage() {
        if (active == null || web == null) return;
        if (SystemClock.elapsedRealtime() >= deadline || !active.isFile()) {
            finish(error("Duck.ai tardó demasiado en responder.", 504));
            return;
        }
        WebView origin = web;
        handler.postDelayed(poll, 450);
        if (!allowed(origin.getUrl())) return;
        origin.evaluateJavascript(command, value -> {
            if (web != origin || active == null) return;
            try {
                Object decoded = new JSONTokener(value).nextValue();
                if (!(decoded instanceof String)) return;
                JSONObject result = new JSONObject((String) decoded);
                if (result.has("text") || result.has("error")) finish(result);
            } catch (Exception ignored) { }
        });
    }

    private void finish(JSONObject result) {
        handler.removeCallbacks(poll);
        if (active != null && active.isFile()) reply(active, result);
        active = null;
        command = null;
        if (web != null) {
            WebView old = web;
            web = null;
            old.stopLoading();
            old.destroy();
        }
    }

    private void reply(File request, JSONObject result) {
        String id = request.getName().replace(".request", "");
        File staging = new File(directory, id + ".tmp");
        try {
            Files.write(staging.toPath(), result.toString().getBytes(StandardCharsets.UTF_8));
            Files.move(staging.toPath(), new File(directory, id + ".response").toPath(), StandardCopyOption.ATOMIC_MOVE);
        } catch (IOException ignored) {
            staging.delete();
        } finally {
            request.delete();
        }
    }

    void close() {
        closed = true;
        watcher.stopWatching();
        finish(error("Duck.ai se detuvo junto con el bot.", 503));
        handler.removeCallbacksAndMessages(null);
        File[] files = directory.listFiles();
        if (files != null) for (File file : files) file.delete();
        directory.delete();
    }

    private static JSONObject error(String message, int status) {
        JSONObject result = new JSONObject();
        try { result.put("error", message).put("status", status); } catch (Exception ignored) {}
        return result;
    }

    static WebView createWebView(Context context) {
        WebView view = new WebView(context);
        WebSettings settings = view.getSettings();
        settings.setJavaScriptEnabled(true);
        settings.setDomStorageEnabled(true);
        settings.setAllowFileAccess(false);
        settings.setAllowContentAccess(false);
        settings.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
        settings.setSupportMultipleWindows(false);
        view.setWebViewClient(new DuckNavigation());
        return view;
    }

    static void open(WebView view) { view.loadUrl(HOME); }

    private static boolean allowed(String address) {
        if (address == null) return false;
        Uri uri = Uri.parse(address);
        return "https".equals(uri.getScheme()) && "duck.ai".equals(uri.getHost()) && uri.getPort() == -1;
    }

    private static class DuckNavigation extends WebViewClient {
        @Override public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
            return request.isForMainFrame() && !allowed(request.getUrl().toString());
        }
    }
}
