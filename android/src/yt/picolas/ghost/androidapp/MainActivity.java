package yt.picolas.ghost.androidapp;

import android.Manifest;
import android.animation.ValueAnimator;
import android.app.Activity;
import android.app.AlertDialog;
import android.content.ClipData;
import android.content.ClipboardManager;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.content.res.ColorStateList;
import android.graphics.Color;
import android.graphics.Typeface;
import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.graphics.drawable.GradientDrawable;
import android.graphics.drawable.RippleDrawable;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.os.SystemClock;
import android.text.InputType;
import android.util.Base64;
import android.view.Gravity;
import android.view.MotionEvent;
import android.view.animation.DecelerateInterpolator;
import android.view.View;
import android.view.WindowInsets;
import android.widget.EditText;
import android.widget.FrameLayout;
import android.widget.ImageView;
import android.widget.LinearLayout;
import android.widget.ScrollView;
import android.widget.TextView;
import android.widget.Toast;
import org.json.JSONObject;
import org.json.JSONArray;
import java.io.File;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.StandardCopyOption;
import java.util.Arrays;
import java.util.Comparator;
import java.util.Map;
import java.util.LinkedHashMap;
import java.util.Set;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.Locale;
import java.util.TreeMap;
import java.util.UUID;
import java.util.regex.Pattern;

public final class MainActivity extends Activity {
    private final int background = 0xff090909;
    private final int panel = 0xa8232323;
    private final int border = 0x37ffffff;
    private final int white = 0xfff7f7f7;
    private final int muted = 0xffbfbfbf;
    private static final Pattern CHANNEL = Pattern.compile(
        "https://(?:www\\.)?whatsapp\\.com/channel/[A-Za-z0-9_-]{10,128}/?(?:[?#].*)?",
        Pattern.CASE_INSENSITIVE);
    private static final Pattern PHONE = Pattern.compile("[0-9]{8,15}");
    private static final String[] AI_IDS = {"gemini", "gpt", "deepseek", "nemotron", "claude"};
    private static final String[] AI_NAMES = {"Gemini", "ChatGPT", "DeepSeek", "NVIDIA Nemotron", "Claude Haiku 5.5"};
    private static final ExecutorService AI_TESTS = Executors.newFixedThreadPool(2);
    private static final ExecutorService DUCK_TESTS = Executors.newSingleThreadExecutor();
    private static final ExecutorService UPDATE_CHECKS = Executors.newSingleThreadExecutor();
    private static final Set<String> AI_TESTING = ConcurrentHashMap.newKeySet();
    private final Map<String, TextView> aiStates = new LinkedHashMap<>();
    private final Map<String, View> aiButtons = new LinkedHashMap<>();
    private final Handler handler = new Handler(Looper.getMainLooper());
    private LinearLayout root, content, tabs, pairing, linkOptions, dashboard, subbotRows;
    private ScrollView scroller;
    private TextView status, detail, logs, startQr, startCode, stop, remove, count, pairTitle, pairCode;
    private TextView startControl, stopControl, uptime, activityTitle;
    private TextView updateControl, updateDetail;
    private boolean checkingUpdate;
    private String updateMessage = "";
    private TextView messageCount, commandCount, ramCount, pluginCount, subbotCount, channelDetail, groupDetail, aiDetail;
    private LinearLayout controls, uptimePanel;
    private String renderedStage = "";
    private String renderedSubbots;
    private ImageView qr;
    private String page = "Panel", renderedPair = "";
    private int logRevision = -1;
    private File openDirectory;
    private final Runnable refresh = new Runnable() {
        @Override public void run() {
            update();
            refreshAiRows();
            handler.postDelayed(this, 750);
        }
    };

    @Override public void onCreate(Bundle state) {
        super.onCreate(state);
        FrameLayout window = new FrameLayout(this);
        window.setBackgroundColor(background);
        window.addView(new GlassBackdrop(this), new FrameLayout.LayoutParams(-1, -1));
        root = stack();
        window.addView(root, new FrameLayout.LayoutParams(-1, -1));
        root.setOnApplyWindowInsetsListener((view, insets) -> {
            if (Build.VERSION.SDK_INT >= 30) {
                android.graphics.Insets bars = insets.getInsets(WindowInsets.Type.systemBars() | WindowInsets.Type.displayCutout());
                view.setPadding(bars.left, bars.top, bars.right, bars.bottom);
            }
            return insets;
        });
        setContentView(window);
        LinearLayout top = stack();
        top.setPadding(dp(22), dp(15), dp(22), dp(12));
        LinearLayout brand = new LinearLayout(this);
        brand.setGravity(Gravity.CENTER_VERTICAL);
        ImageView icon = new ImageView(this);
        icon.setImageResource(R.drawable.ghost);
        icon.setBackground(surface(0x24ffffff, border, 14));
        icon.setPadding(dp(6), dp(6), dp(6), dp(6));
        brand.addView(icon, new LinearLayout.LayoutParams(dp(40), dp(40)));
        TextView title = label("Ghost Bot", 26, white, true);
        title.setLetterSpacing(-.035f);
        LinearLayout.LayoutParams titleLayout = new LinearLayout.LayoutParams(-2, -2);
        titleLayout.leftMargin = dp(9);
        brand.addView(title, titleLayout);
        top.addView(brand);
        tabs = new LinearLayout(this);
        tabs.setPadding(dp(4), dp(4), dp(4), dp(4));
        tabs.setBackground(surface(0x80151515, border, 24));
        add(top, tabs, 16);
        root.addView(top);
        scroller = new ScrollView(this);
        scroller.setFillViewport(true);
        scroller.setVerticalScrollBarEnabled(false);
        root.addView(scroller, new LinearLayout.LayoutParams(-1, 0, 1));
        open("Panel");
    }

    @Override public void onResume() { super.onResume(); handler.post(refresh); }
    @Override public void onPause() { handler.removeCallbacks(refresh); super.onPause(); }
    private int dp(float value) { return (int) (getResources().getDisplayMetrics().density * value + .5f); }
    private LinearLayout stack() {
        LinearLayout layout = new LinearLayout(this);
        layout.setOrientation(LinearLayout.VERTICAL);
        return layout;
    }
    private GradientDrawable surface(int fill, int stroke, int radius) {
        GradientDrawable shape = new GradientDrawable();
        shape.setColor(fill);
        shape.setCornerRadius(dp(radius));
        if (stroke != Color.TRANSPARENT) shape.setStroke(dp(1), stroke);
        return shape;
    }
    private TextView label(String value, int size, int color, boolean bold) {
        TextView text = new TextView(this);
        text.setText(value);
        text.setTextSize(size);
        text.setTextColor(color);
        text.setLineSpacing(dp(4), 1f);
        if (bold) text.setTypeface(Typeface.create("sans-serif-medium", Typeface.NORMAL));
        return text;
    }
    private TextView button(String value, boolean selected, Runnable action) {
        TextView text = label(value, 14, selected ? background : white, true);
        text.setGravity(Gravity.CENTER);
        text.setMinHeight(dp(49));
        text.setPadding(dp(11), dp(8), dp(11), dp(8));
        text.setBackground(new RippleDrawable(ColorStateList.valueOf(selected ? 0x35000000 : 0x33ffffff),
            surface(selected ? white : panel, selected ? Color.TRANSPARENT : border, 18), null));
        text.setOnClickListener(view -> action.run());
        text.setOnTouchListener((view, event) -> {
            if (!ValueAnimator.areAnimatorsEnabled() || !view.isEnabled()) return false;
            switch (event.getActionMasked()) {
                case MotionEvent.ACTION_DOWN:
                    view.animate().scaleX(.965f).scaleY(.965f).setDuration(95).start();
                    break;
                case MotionEvent.ACTION_UP:
                case MotionEvent.ACTION_CANCEL:
                    view.animate().scaleX(1).scaleY(1).setDuration(150).start();
                    break;
                default: break;
            }
            return false;
        });
        text.setFocusable(true);
        return text;
    }
    private void add(LinearLayout area, View item, int top) {
        LinearLayout.LayoutParams params = new LinearLayout.LayoutParams(-1, -2);
        params.topMargin = dp(top);
        area.addView(item, params);
    }
    private LinearLayout card() {
        LinearLayout card = stack();
        card.setBackground(surface(panel, border, 24));
        card.setPadding(dp(18), dp(17), dp(18), dp(17));
        return card;
    }
    private void open(String name) {
        page = name;
        tabs.removeAllViews();
        for (String tab : new String[]{"Panel", "Consola", "Archivos"}) {
            boolean selected = tab.equals(name);
            LinearLayout.LayoutParams params = new LinearLayout.LayoutParams(0, dp(43), 1);
            params.rightMargin = dp("Archivos".equals(tab) ? 0 : 3);
            TextView item = button(tab, selected, () -> open(tab));
            item.setMinHeight(0);
            if (!selected) item.setBackground(new RippleDrawable(ColorStateList.valueOf(0x33ffffff),
                surface(Color.TRANSPARENT, Color.TRANSPARENT, 19), null));
            tabs.addView(item, params);
        }
        scroller.removeAllViews();
        content = stack();
        content.setPadding(dp(22), dp(8), dp(22), dp(32));
        scroller.addView(content);
        scroller.scrollTo(0, 0);
        if ("Panel".equals(name)) layoutPanel();
        else if ("Consola".equals(name)) layoutConsole();
        else layoutFiles();
        update();
        if (ValueAnimator.areAnimatorsEnabled()) {
            content.setAlpha(0f);
            content.setTranslationY(dp(8));
            content.animate().alpha(1f).translationY(0f).setDuration(220)
                .setInterpolator(new DecelerateInterpolator()).start();
        }
    }

    private void layoutPanel() {
        LinearLayout card = card();
        GradientDrawable hero = new GradientDrawable(GradientDrawable.Orientation.TL_BR,
            new int[] {0x833e3e3e, 0xc2111111});
        hero.setCornerRadius(dp(30));
        hero.setStroke(dp(1), 0x65ffffff);
        card.setBackground(hero);
        card.setPadding(dp(20), dp(20), dp(20), dp(20));
        count = label("", 11, white, true);
        count.setLetterSpacing(.11f);
        count.setPadding(dp(10), dp(5), dp(10), dp(5));
        count.setBackground(surface(0x27ffffff, border, 16));
        card.addView(count, new LinearLayout.LayoutParams(-2, -2));
        status = label("", 29, white, true);
        status.setLetterSpacing(-.035f);
        add(card, status, 9);
        detail = label("", 14, muted, false);
        add(card, detail, 5);

        uptimePanel = stack();
        add(uptimePanel, label("Tiempo activo", 13, muted, false), 0);
        uptime = label("00:00:00", 37, white, false);
        uptime.setTypeface(Typeface.create("sans-serif-light", Typeface.NORMAL));
        uptime.setFontFeatureSettings("tnum");
        uptime.setContentDescription("Tiempo activo del bot");
        add(uptimePanel, uptime, 1);
        add(card, uptimePanel, 14);

        controls = new LinearLayout(this);
        startControl = button("▶   Start", true, () -> startBot("resume", null));
        startControl.setContentDescription("Start, encender el bot");
        stopControl = button("■   Stop", false, () -> stopService(new Intent(this, BotService.class)));
        stopControl.setContentDescription("Stop, apagar el bot");
        LinearLayout.LayoutParams first = new LinearLayout.LayoutParams(0, dp(51), 1);
        first.rightMargin = dp(9);
        controls.addView(startControl, first);
        controls.addView(stopControl, new LinearLayout.LayoutParams(0, dp(51), 1));
        add(card, controls, 17);
        updateControl = button("Buscar actualización del bot", false, this::checkBotUpdate);
        add(card, updateControl, 10);
        updateDetail = label("", 13, muted, false);
        add(card, updateDetail, 5);
        renderUpdateControl();
        remove = button("Borrar sesión del bot principal", false, this::askReset);
        add(card, remove, 10);
        add(content, card, 0);

        pairing = card();
        pairing.setVisibility(View.GONE);
        pairTitle = label("", 15, white, true);
        add(pairing, pairTitle, 0);
        qr = new ImageView(this);
        qr.setContentDescription("QR de vinculación de WhatsApp");
        qr.setAdjustViewBounds(true);
        qr.setMaxWidth(dp(300));
        qr.setMaxHeight(dp(300));
        LinearLayout.LayoutParams qrParams = new LinearLayout.LayoutParams(-2, -2);
        qrParams.gravity = Gravity.CENTER_HORIZONTAL;
        qrParams.topMargin = dp(10);
        pairing.addView(qr, qrParams);
        pairCode = button("", true, () -> {
            ClipboardManager clipboard = getSystemService(ClipboardManager.class);
            clipboard.setPrimaryClip(ClipData.newPlainText("Código de WhatsApp", renderedPair));
            Toast.makeText(this, "Código copiado", Toast.LENGTH_SHORT).show();
        });
        add(pairing, pairCode, 12);
        add(content, pairing, 12);
        renderedPair = "";

        startQr = button("Vincular con QR", true, () -> startBot("qr", null));
        startCode = button("Vincular con número", false, this::askPhone);
        stop = button("Cancelar vinculación", false, () -> stopService(new Intent(this, BotService.class)));
        linkOptions = stack();
        add(linkOptions, startQr, 0);
        add(linkOptions, startCode, 9);
        add(linkOptions, stop, 9);
        add(linkOptions, label("En WhatsApp, abrí Dispositivos vinculados.", 13, muted, false), 15);
        add(content, linkOptions, 13);

        dashboard = stack();
        activityTitle = label("Estadísticas", 22, white, true);
        add(dashboard, activityTitle, 1);
        LinearLayout topMetrics = new LinearLayout(this);
        LinearLayout bottomMetrics = new LinearLayout(this);
        messageCount = metric(topMetrics, "Mensajes procesados", true);
        commandCount = metric(topMetrics, "Comandos ejecutados", false);
        ramCount = metric(bottomMetrics, "RAM del motor", true);
        pluginCount = metric(bottomMetrics, "Plugins cargados", false);
        add(dashboard, topMetrics, 9);
        add(dashboard, bottomMetrics, 8);

        LinearLayout subbots = card();
        add(subbots, label("Subbots", 21, white, true), 0);
        subbotCount = label("", 14, white, true);
        add(subbots, subbotCount, 5);
        subbotRows = stack();
        add(subbots, subbotRows, 10);
        add(dashboard, subbots, 15);

        LinearLayout channel = card();
        add(channel, label("Canal de WhatsApp", 20, white, true), 0);
        channelDetail = label("", 14, muted, false);
        add(channel, channelDetail, 7);
        add(channel, button("Configurar canal", false, this::askChannel), 12);
        add(dashboard, channel, 13);

        LinearLayout group = card();
        add(group, label("Grupo oficial", 20, white, true), 0);
        groupDetail = label("", 14, muted, false);
        add(group, groupDetail, 7);
        add(group, button("Configurar grupo oficial", false, () -> askAutomaticLink(true)), 12);
        add(dashboard, group, 13);

        LinearLayout ai = card();
        add(ai, label("Inteligencia artificial", 20, white, true), 0);
        aiDetail = label("", 14, muted, false);
        add(ai, aiDetail, 7);
        add(ai, button("Opciones de IA", false, this::askAi), 12);
        add(dashboard, ai, 13);

        add(content, dashboard, 14);
        renderedSubbots = null;
    }

    private TextView metric(LinearLayout row, String title, boolean first) {
        LinearLayout tile = card();
        tile.setPadding(dp(14), dp(13), dp(14), dp(13));
        TextView value = label("—", 25, white, true);
        value.setFontFeatureSettings("tnum");
        add(tile, value, 0);
        add(tile, label(title, 12, muted, false), 3);
        LinearLayout.LayoutParams params = new LinearLayout.LayoutParams(0, -2, 1);
        if (first) params.rightMargin = dp(8);
        row.addView(tile, params);
        return value;
    }

    private void updateStats(boolean active, JSONObject state) {
        JSONObject stats = json(new File(BotService.workDirectory(this), "stats.json"));
        long started = BotService.startedAtElapsed;
        long seconds = active && started > 0 ? Math.max(0, (SystemClock.elapsedRealtime() - started) / 1000) : 0;
        String value = String.format(Locale.ROOT, "%02d:%02d:%02d", seconds / 3600, seconds / 60 % 60, seconds % 60);
        if (!value.contentEquals(uptime.getText())) uptime.setText(value);
        activityTitle.setText(!active && stats.has("messages") ? "Estadísticas de la última sesión" : "Estadísticas");
        messageCount.setText(stats.has("messages") ? stats.optString("messages") : "—");
        commandCount.setText(stats.has("commands") ? stats.optString("commands") : "—");
        long ram = stats.optLong("ramBytes", 0);
        ramCount.setText(active && ram > 0 ? Math.round(ram / 1_000_000.0) + " MB" : "—");
        int plugins = state.optInt("commands", 0);
        pluginCount.setText(plugins > 0 ? Integer.toString(plugins) : "—");
    }

    private JSONObject json(File file) {
        try {
            return new JSONObject(new String(Files.readAllBytes(file.toPath()), StandardCharsets.UTF_8));
        } catch (Exception error) {
            return new JSONObject();
        }
    }

    private void saveAutomaticLink(String filename, String url, boolean enabled) throws Exception {
        File work = BotService.workDirectory(this);
        Files.createDirectories(work.toPath());
        File target = new File(work, filename);
        File temporary = new File(work, filename + ".tmp");
        JSONObject plan = new JSONObject().put("url", url).put("enabled", enabled)
            .put("revision", UUID.randomUUID().toString());
        Files.write(temporary.toPath(), plan.toString().getBytes(StandardCharsets.UTF_8));
        Files.move(temporary.toPath(), target.toPath(), StandardCopyOption.REPLACE_EXISTING, StandardCopyOption.ATOMIC_MOVE);
    }

    private void askChannel() {
        askAutomaticLink(false);
    }

    private void askAutomaticLink(boolean group) {
        String filename = group ? "group-plan.json" : "channel-plan.json";
        JSONObject plan = json(new File(BotService.workDirectory(this), filename));
        EditText input = new EditText(this);
        input.setInputType(InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_VARIATION_URI);
        input.setSingleLine(true);
        input.setHint(group ? "https://chat.whatsapp.com/…" : "https://whatsapp.com/channel/…");
        input.setText(plan.optString("url"));
        LinearLayout frame = stack();
        frame.setPadding(dp(23), dp(10), dp(23), 0);
        frame.addView(input);
        AlertDialog.Builder builder = new AlertDialog.Builder(this).setTitle(group ? "Grupo oficial" : "Seguimiento automático")
            .setMessage(group
                ? "Los subbots vinculados usarán esta invitación al conectarse. Si el grupo requiere aprobación, un administrador tendrá que aceptar la solicitud."
                : "Los subbots vinculados seguirán este canal cuando se conecten.")
            .setView(frame).setNegativeButton("Cancelar", null).setPositiveButton("Activar", null);
        if (plan.optBoolean("enabled")) builder.setNeutralButton("Desactivar", (dialog, item) -> {
            try { saveAutomaticLink(filename, plan.optString("url"), false); update(); }
            catch (Exception error) { Toast.makeText(this, "No se pudo guardar el ajuste.", Toast.LENGTH_SHORT).show(); }
        });
        AlertDialog dialog = builder.create();
        dialog.setOnShowListener(ignored -> dialog.getButton(AlertDialog.BUTTON_POSITIVE).setOnClickListener(view -> {
            String url = input.getText().toString().trim();
            boolean valid = group
                ? url.matches("https://chat\\.whatsapp\\.com/[A-Za-z0-9_-]{16,64}/?(?:[?#].*)?")
                : CHANNEL.matcher(url).matches();
            if (url.length() > 512 || !valid) {
                input.setError(group ? "Pegá una invitación de grupo de WhatsApp válida" : "Pegá un enlace de canal de WhatsApp válido");
                return;
            }
            try { saveAutomaticLink(filename, url, true); dialog.dismiss(); update(); }
            catch (Exception error) { input.setError("No se pudo guardar el ajuste"); }
        }));
        dialog.show();
    }

    private void askAi() {
        LinearLayout rows = stack();
        rows.setPadding(dp(20), 0, dp(20), dp(12));
        ScrollView scroll = new ScrollView(this);
        scroll.addView(rows);
        add(rows, button("Abrir Duck.ai", false, this::openDuckAi), 10);
        for (int index = 0; index < AI_IDS.length; index++) {
            String provider = AI_IDS[index];
            LinearLayout row = new LinearLayout(this);
            row.setGravity(Gravity.CENTER_VERTICAL);
            LinearLayout text = stack();
            text.addView(label(AI_NAMES[index] + " · ." + provider, 15, white, true));
            TextView state = label("", 13, muted, false);
            add(text, state, 3);
            row.addView(text, new LinearLayout.LayoutParams(0, -2, 1));
            View test = button("Probar", false, () -> startAiTest(provider));
            LinearLayout.LayoutParams buttonParams = new LinearLayout.LayoutParams(-2, dp(44));
            buttonParams.leftMargin = dp(8);
            row.addView(test, buttonParams);
            add(rows, row, 10);
            aiStates.put(provider, state);
            aiButtons.put(provider, test);
        }
        AlertDialog dialog = new AlertDialog.Builder(this).setTitle("Opciones de IA")
            .setMessage("Cada prueba envía un mensaje fijo al proveedor y mide su respuesta.")
            .setView(scroll).setNegativeButton("Cerrar", null).setNeutralButton("Probar todas", null).create();
        dialog.setOnDismissListener(ignored -> { aiStates.clear(); aiButtons.clear(); });
        dialog.setOnShowListener(ignored -> {
            dialog.getButton(AlertDialog.BUTTON_NEUTRAL).setOnClickListener(view -> {
                for (String id : AI_IDS) startAiTest(id);
            });
            refreshAiRows();
        });
        dialog.show();
    }

    private void openDuckAi() {
        try {
            android.webkit.WebView page = DuckLocal.createWebView(this);
            AlertDialog dialog = new AlertDialog.Builder(this).setTitle("Duck.ai en el celular")
                .setView(page).setPositiveButton("Cerrar", null).create();
            dialog.setOnDismissListener(ignored -> {
                if (page.getParent() instanceof android.view.ViewGroup) {
                    ((android.view.ViewGroup) page.getParent()).removeView(page);
                }
                page.destroy();
            });
            dialog.show();
            dialog.getWindow().setLayout(-1, Math.round(getResources().getDisplayMetrics().heightPixels * 0.84f));
            DuckLocal.open(page);
        } catch (Exception error) {
            Toast.makeText(this, "No se pudo abrir Duck.ai.", Toast.LENGTH_SHORT).show();
        }
    }

    private void startAiTest(String provider) {
        if (!AI_TESTING.add(provider)) return;
        android.content.Context app = getApplicationContext();
        ExecutorService executor = "claude".equals(provider) ? DUCK_TESTS : AI_TESTS;
        executor.execute(() -> {
            JSONObject result;
            try {
                result = BotService.runAiProbe(app, provider);
            } catch (Exception error) {
                result = new JSONObject();
                try {
                    result.put("status", "unavailable").put("detail", "No se pudo iniciar la prueba.");
                } catch (Exception ignored) {}
            }
            try {
                result.put("checkedAt", System.currentTimeMillis());
                app.getSharedPreferences("ai-status", MODE_PRIVATE).edit().putString(provider, result.toString()).apply();
            } catch (Exception ignored) {
            } finally {
                AI_TESTING.remove(provider);
            }
            handler.post(() -> { if (!isDestroyed()) refreshAiRows(); });
        });
        refreshAiRows();
    }

    private void refreshAiRows() {
        if (aiStates.isEmpty()) return;
        android.content.SharedPreferences results = getSharedPreferences("ai-status", MODE_PRIVATE);
        for (Map.Entry<String, TextView> row : aiStates.entrySet()) {
            String provider = row.getKey();
            boolean testing = AI_TESTING.contains(provider);
            aiButtons.get(provider).setEnabled(!testing);
            String message = testing ? "Prueba en curso…" : "Sin probar";
            int color = muted;
            if (!testing) {
                try {
                    JSONObject result = new JSONObject(results.getString(provider, "{}"));
                    if (result.has("status")) {
                        boolean ok = "ok".equals(result.optString("status"));
                        String headline = ok ? "Respondió" : "limited".equals(result.optString("status")) ? "Límite de uso"
                            : "maintenance".equals(result.optString("status")) ? "En mantenimiento"
                            : "timeout".equals(result.optString("status")) ? "Sin respuesta a tiempo"
                            : "No disponible";
                        long at = result.optLong("checkedAt");
                        String time = at > 0 ? android.text.format.DateUtils.getRelativeTimeSpanString(
                            at, System.currentTimeMillis(), android.text.format.DateUtils.MINUTE_IN_MILLIS).toString() : "";
                        message = headline + (ok ? " · " + result.optLong("durationMs") + " ms" : "")
                            + "\n" + result.optString("detail") + (time.isEmpty() ? "" : " · " + time);
                        color = ok ? 0xff9be3b6 : 0xffffc68a;
                    }
                } catch (Exception ignored) {}
            }
            row.getValue().setTextColor(color);
            row.getValue().setText(message);
        }
    }

    private String subbotStatus(String state, boolean active, String follow) {
        String label;
        if (!active) label = "En pausa";
        else if ("ready".equals(state)) label = "Conectado";
        else if ("reconnecting".equals(state)) label = "Reconectando";
        else if ("error".equals(state) || "disconnected".equals(state)) label = "Desconectado";
        else if (("pairing_code_ready".equals(state) || "pairing_qr_ready".equals(state))) label = "Esperando vinculación";
        else label = "Conectando";
        if ("following".equals(follow)) return label + " · Siguiendo canal";
        if ("error".equals(follow)) return label + " · Seguimiento fallido";
        if ("pending".equals(follow)) return label + " · Canal pendiente";
        return label;
    }

    private String deletionStatus(File work, String phone) {
        if (new File(work, "subbot-delete/" + phone + ".json").isFile()) return "Borrando…";
        return json(new File(work, "subbot-delete/" + phone + ".error")).optString("error");
    }

    private void confirmSubbotDeletion(String phone) {
        if (!PHONE.matcher(phone).matches()) return;
        new AlertDialog.Builder(this)
            .setTitle("Borrar subbot")
            .setMessage("Se borrará la sesión de +" + phone + ". Para volver a usar ese subbot, tendrás que vincularlo de nuevo.")
            .setNegativeButton("Cancelar", null)
            .setPositiveButton("Borrar", (dialog, item) -> {
                File work = BotService.workDirectory(this);
                File queue = new File(work, "subbot-delete");
                File request = new File(queue, phone + ".json");
                try {
                    Files.createDirectories(queue.toPath());
                    Files.deleteIfExists(new File(queue, phone + ".error").toPath());
                    if (BotService.running) {
                        File staging = new File(queue, phone + ".tmp");
                        Files.write(staging.toPath(), "{}".getBytes(StandardCharsets.UTF_8));
                        Files.move(staging.toPath(), request.toPath(),
                            StandardCopyOption.ATOMIC_MOVE, StandardCopyOption.REPLACE_EXISTING);
                    } else {
                        SessionFiles.erase(new File(work, "data/auth/ghost-subbot-" + phone));
                        Files.deleteIfExists(new File(work, "avatars/" + phone + ".jpg").toPath());
                        Files.deleteIfExists(request.toPath());
                        Toast.makeText(this, "Subbot borrado del panel.", Toast.LENGTH_SHORT).show();
                    }
                    update();
                } catch (Exception error) {
                    Toast.makeText(this, "No se pudo borrar el subbot.", Toast.LENGTH_SHORT).show();
                }
            }).show();
    }

    private void updateOfficialGroup(File work, Map<String, String> entries) {
        JSONObject plan = json(new File(work, "group-plan.json"));
        if (!plan.optBoolean("enabled")) {
            groupDetail.setText("Unión automática desactivada.");
            return;
        }
        JSONObject state = json(new File(work, "group-state.json"));
        if (!plan.optString("revision").equals(state.optString("revision")) || state.optString("name").isEmpty()) {
            groupDetail.setText(plan.optString("revision").equals(state.optString("revision"))
                && !state.optString("error").isEmpty() ? state.optString("error")
                : "Grupo configurado. Se aplicará cuando se conecten los subbots.");
            return;
        }
        JSONObject results = state.optJSONObject("results");
        int joined = 0;
        int approval = 0;
        int failed = 0;
        if (results != null) for (String phone : entries.keySet()) {
            switch (results.optString(phone)) {
                case "joined": joined++; break;
                case "approval": approval++; break;
                case "error": failed++; break;
            }
        }
        groupDetail.setText(state.optString("name") + "\n" + joined + " unidos · " + approval
            + " esperando aprobación · " + failed + " con error · "
            + (entries.size() - joined - approval - failed) + " pendientes");
    }

    private void updateDashboard(boolean active) {
        File work = BotService.workDirectory(this);
        JSONObject plan = json(new File(work, "channel-plan.json"));
        aiDetail.setText("Claude usa Duck.ai en este celular mientras Ghost Bot está activo.");
        JSONObject channel = json(new File(work, "channel-state.json"));
        boolean enabled = plan.optBoolean("enabled");
        boolean currentChannel = enabled && plan.optString("revision").equals(channel.optString("revision"));
        JSONObject results = currentChannel ? channel.optJSONObject("results") : null;
        String channelName = currentChannel ? channel.optString("name") : "";
        String error = currentChannel ? channel.optString("error") : "";

        Map<String, String> entries = new TreeMap<>();
        File[] folders = new File(work, "data/auth").listFiles(File::isDirectory);
        if (folders != null) for (File folder : folders) {
            String name = folder.getName();
            if (!name.startsWith("ghost-subbot-")) continue;
            String phone = name.substring("ghost-subbot-".length());
            if (PHONE.matcher(phone).matches() && json(new File(folder, "creds.json")).optBoolean("registered")) {
                entries.put(phone, "registered");
            }
        }
        if (active) {
            JSONArray snapshot = json(new File(work, "subbots.json")).optJSONArray("subbots");
            if (snapshot != null) for (int i = 0; i < snapshot.length(); i++) {
                JSONObject sub = snapshot.optJSONObject(i);
                if (sub == null) continue;
                String phone = sub.optString("phone");
                if (PHONE.matcher(phone).matches()) entries.put(phone, sub.optString("status"));
            }
        }
        int connected = 0;
        int following = 0;
        int failed = 0;
        StringBuilder signature = new StringBuilder();
        for (Map.Entry<String, String> item : entries.entrySet()) {
            String phone = item.getKey();
            if (active && "ready".equals(item.getValue())) connected++;
            String follow = results != null ? results.optString(phone) : "";
            if ("following".equals(follow)) following++;
            if ("error".equals(follow)) failed++;
            signature.append(phone).append(deletionStatus(work, phone)).append(subbotStatus(item.getValue(), active, enabled && follow.isEmpty() ? "pending" : follow))
                .append(new File(work, "avatars/" + phone + ".jpg").lastModified()).append(';');
        }
        subbotCount.setText(connected + " conectados · " + entries.size() + " en total");
        updateOfficialGroup(work, entries);
        String summary = following + " siguiendo · " + failed + " con error";
        channelDetail.setText(!enabled ? "Seguimiento automático desactivado."
            : !error.isEmpty() ? error
            : channelName.isEmpty() ? "Canal configurado. Se aplicará al conectar un subbot."
            : channelName + "\n" + summary);
        String key = signature.toString();
        if (key.equals(renderedSubbots)) return;
        renderedSubbots = key;
        subbotRows.removeAllViews();
        if (entries.isEmpty()) {
            add(subbotRows, label("Todavía no hay subbots. Usá .code desde WhatsApp para vincular uno.", 14, muted, false), 3);
            return;
        }
        for (Map.Entry<String, String> item : entries.entrySet()) {
            String phone = item.getKey();
            String follow = results != null ? results.optString(phone) : "";
            LinearLayout row = new LinearLayout(this);
            row.setGravity(Gravity.CENTER_VERTICAL);
            row.setPadding(dp(9), dp(9), dp(9), dp(9));
            row.setBackground(surface(0x38353535, Color.TRANSPARENT, 15));
            ImageView avatar = new ImageView(this);
            avatar.setBackground(surface(0xff343434, Color.TRANSPARENT, 24));
            avatar.setClipToOutline(true);
            avatar.setScaleType(ImageView.ScaleType.CENTER_CROP);
            Bitmap photo = BitmapFactory.decodeFile(new File(work, "avatars/" + phone + ".jpg").getAbsolutePath());
            if (photo != null) avatar.setImageBitmap(photo);
            else {
                avatar.setImageResource(R.drawable.ghost);
                avatar.setPadding(dp(8), dp(8), dp(8), dp(8));
            }
            row.addView(avatar, new LinearLayout.LayoutParams(dp(44), dp(44)));
            LinearLayout copy = stack();
            copy.setPadding(dp(11), 0, 0, 0);
            add(copy, label("+" + phone, 15, white, true), 0);
            String deletion = deletionStatus(work, phone);
            add(copy, label(deletion.isEmpty()
                ? subbotStatus(item.getValue(), active, enabled && follow.isEmpty() ? "pending" : follow)
                : deletion, 13, muted, false), 2);
            row.addView(copy, new LinearLayout.LayoutParams(0, -2, 1));
            TextView delete = button("Borrar", false, () -> confirmSubbotDeletion(phone));
            delete.setContentDescription("Borrar subbot +" + phone);
            delete.setEnabled(!active || !"Borrando…".equals(deletion));
            LinearLayout.LayoutParams deleteParams = new LinearLayout.LayoutParams(-2, dp(44));
            deleteParams.leftMargin = dp(8);
            row.addView(delete, deleteParams);
            add(subbotRows, row, 7);
        }
    }

    private void layoutConsole() {
        add(content, label("Consola", 27, white, true), 0);
        add(content, label("Estado de conexión y actividad de los comandos.", 15, muted, false), 4);
        if (!BotService.readLog().isEmpty()) {
            add(content, button("Limpiar consola", false, BotService::clearLog), 14);
        }
        LinearLayout card = card();
        logs = label("", 12, white, false);
        logs.setTypeface(Typeface.MONOSPACE);
        logs.setTextIsSelectable(true);
        add(card, logs, 0);
        add(content, card, 14);
        logRevision = -1;
    }

    private void layoutFiles() {
        add(content, label("Archivos", 27, white, true), 0);
        File bot = BotService.botDirectory(this);
        File work = BotService.workDirectory(this);
        if (openDirectory == null) {
            add(content, button("Plugins", false, () -> browse(new File(bot, "plugins"))), 14);
            add(content, button("Utilidades", false, () -> browse(new File(bot, "utils"))), 8);
            add(content, button("Archivos generados", false, () -> browse(new File(work, "cache"))), 8);
            add(content, label("Vista local de los archivos del bot.", 14, muted, false), 15);
            return;
        }
        add(content, button("Volver a carpetas", false, () -> browse(null)), 11);
        add(content, label(openDirectory.getName(), 15, white, true), 12);
        File[] files = openDirectory.listFiles(File::isFile);
        if (files == null || files.length == 0) {
            add(content, label("Carpeta vacía. Los archivos aparecen cuando arranca el bot o se generan resultados.", 15, muted, false), 10);
            return;
        }
        Arrays.sort(files, Comparator.comparing(File::getName));
        for (File file : files) {
            add(content, button(file.getName() + "  ·  " + (file.length() + 1023) / 1024 + " KB",
                false, () -> preview(file)), 7);
        }
    }

    private void browse(File directory) { openDirectory = directory; open("Archivos"); }
    private void preview(File file) {
        if (!(file.getName().endsWith(".js") || file.getName().endsWith(".json") || file.getName().endsWith(".txt"))
                || file.length() > 96_000) {
            Toast.makeText(this, "Vista previa disponible para archivos de texto de hasta 96 KB.", Toast.LENGTH_SHORT).show();
            return;
        }
        try {
            String text = new String(Files.readAllBytes(file.toPath()), StandardCharsets.UTF_8);
            ScrollView area = new ScrollView(this);
            TextView source = label(text, 12, white, false);
            source.setTypeface(Typeface.MONOSPACE);
            source.setPadding(dp(16), dp(8), dp(16), dp(8));
            source.setTextIsSelectable(true);
            area.addView(source);
            AlertDialog dialog = new AlertDialog.Builder(this).setTitle(file.getName()).setView(area)
                .setPositiveButton("Cerrar", null).create();
            dialog.show();
            dialog.getWindow().setLayout(-1, Math.min(getResources().getDisplayMetrics().heightPixels * 3 / 4, dp(660)));
        } catch (Exception error) {
            Toast.makeText(this, "No se pudo abrir el archivo.", Toast.LENGTH_SHORT).show();
        }
    }

    private File credentials() {
        return new File(SessionFiles.mainAuthDirectory(BotService.workDirectory(this)), "creds.json");
    }
    private boolean linked() {
        try {
            return credentials().isFile() && new JSONObject(new String(
                Files.readAllBytes(credentials().toPath()), StandardCharsets.UTF_8)).optBoolean("registered");
        } catch (Exception ignored) { return false; }
    }
    private void askReset() {
        new AlertDialog.Builder(this).setTitle("Borrar sesión del bot principal")
            .setMessage("Se detendrá el bot y se borrará su sesión en este teléfono. Después podés vincularlo con QR o código. Si el vínculo anterior sigue en WhatsApp, podés quitarlo en Dispositivos vinculados.")
            .setNegativeButton("Cancelar", null).setPositiveButton("Borrar", (dialog, item) -> {
                BotService.resetMainSession(this);
                update();
            }).show();
    }

    private void askPhone() {
        EditText input = new EditText(this);
        input.setInputType(InputType.TYPE_CLASS_PHONE);
        input.setSingleLine(true);
        input.setHint("+54 9 299 …");
        LinearLayout frame = stack();
        frame.setPadding(dp(23), dp(10), dp(23), 0);
        frame.addView(input);
        AlertDialog dialog = new AlertDialog.Builder(this).setTitle("Vincular con número")
            .setMessage("Ingresá tu número de WhatsApp con código de país.")
            .setView(frame).setNegativeButton("Cancelar", null).setPositiveButton("Generar código", null).create();
        dialog.setOnShowListener(ignored -> dialog.getButton(AlertDialog.BUTTON_POSITIVE).setOnClickListener(view -> {
            String value = input.getText().toString();
            String digits = value.replaceAll("[^0-9]", "");
            if (!value.matches("[+() 0-9-]+") || !digits.matches("[1-9][0-9]{7,14}")) {
                input.setError("Ingresá un número internacional válido");
                return;
            }
            dialog.dismiss();
            startBot("code", digits);
        }));
        dialog.show();
    }

    private void startBot(String mode, String phone) {
        if (BotService.resettingSession) return;
        try {
            if (Build.VERSION.SDK_INT >= 33 && checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS)
                    != PackageManager.PERMISSION_GRANTED && !getPreferences(0).getBoolean("notifications_asked", false)) {
                getPreferences(0).edit().putBoolean("notifications_asked", true).apply();
                requestPermissions(new String[]{Manifest.permission.POST_NOTIFICATIONS}, 100);
            }
            startForegroundService(new Intent(this, BotService.class).setAction("start")
                .putExtra("mode", mode).putExtra("phone", phone));
        } catch (RuntimeException error) {
            Toast.makeText(this, "Android no pudo iniciar el servicio.", Toast.LENGTH_LONG).show();
        }
    }

    private void checkBotUpdate() {
        if (checkingUpdate || BotService.resettingSession) return;
        checkingUpdate = true;
        updateMessage = "Buscando la última versión…";
        renderUpdateControl();
        android.content.Context app = getApplicationContext();
        UPDATE_CHECKS.execute(() -> {
            String message;
            try {
                JSONObject result = BotService.checkUpdate(app);
                int version = result.getInt("version");
                int next = result.optInt("next");
                if (next > version) {
                    message = result.optBoolean("deferred")
                        ? "Revisión " + next + " lista para el próximo inicio."
                        : "Revisión " + next + " descargada. El bot se reiniciará.";
                } else if (result.optBoolean("failedBoot") || result.optBoolean("unavailable")) {
                    message = "No se pudo completar la actualización. Revisión disponible: " + version + ".";
                } else {
                    message = "Última revisión disponible: " + version + ".";
                }
            } catch (Exception error) {
                message = "No se pudo buscar la actualización. Probá de nuevo.";
            }
            String statusMessage = message;
            runOnUiThread(() -> {
                checkingUpdate = false;
                updateMessage = statusMessage;
                if (!isDestroyed()) renderUpdateControl();
            });
        });
    }

    private void renderUpdateControl() {
        updateControl.setEnabled(!checkingUpdate);
        updateDetail.setText(updateMessage);
        updateDetail.setVisibility(updateMessage.isEmpty() ? View.GONE : View.VISIBLE);
    }

    private void update() {
        if ("Consola".equals(page)) {
            if (logRevision != BotService.revision) {
                logRevision = BotService.revision;
                String text = BotService.readLog();
                logs.setText(text.isEmpty() ? "Todavía no hay actividad." : text);
            }
            return;
        }
        if (!"Panel".equals(page)) return;
        boolean resetting = BotService.resettingSession;
        boolean active = BotService.running && !resetting;
        JSONObject state = active ? json(new File(BotService.workDirectory(this), "status.json")) : new JSONObject();
        String stage = resetting ? "resetting" : state.optString("status", BotService.localStatus);
        boolean paired = linked() || "ready".equals(stage) || "loggedOut".equals(stage);
        String subtitle;
        String title;
        switch (stage) {
            case "starting": title = "Iniciando"; subtitle = "Preparando el motor local. La primera vez puede tardar unos segundos."; break;
            case "connecting": title = "Conectando"; subtitle = "Buscando una conexión con WhatsApp."; break;
            case "reconnecting": title = "Reconectando"; subtitle = "El bot volverá a intentar la conexión."; break;
            case "qr": title = "Escaneá el QR"; subtitle = "Usá otro dispositivo o pantalla para mostrar el QR si WhatsApp está en este teléfono."; break;
            case "code": title = "Código listo"; subtitle = "En WhatsApp, elegí Vincular con el número de teléfono e ingresá el código."; break;
            case "ready": title = "Conectado"; subtitle = "Probá .menu en WhatsApp. El bot sigue activo en segundo plano."; break;
            case "loggedOut": title = "Sesión cerrada"; subtitle = "Borrá la sesión del bot principal para volver a vincular."; break;
            case "resetting": title = "Borrando sesión"; subtitle = "Cuando termine, podés volver a vincular por QR o código."; break;
            case "error": title = "Error de conexión"; subtitle = state.optString("error", BotService.localError); break;
            default: title = paired ? "Bot apagado" : "Vincular WhatsApp";
                subtitle = paired ? "La sesión está guardada en este teléfono." : "Elegí cómo vincular tu cuenta."; break;
        }
        status.setText(title);
        detail.setText(subtitle);
        count.setText("ready".equals(stage) ? "● EN LÍNEA"
            : active ? "● SERVICIO ACTIVO" : paired ? "○ APAGADO" : "VINCULACIÓN");
        if (!stage.equals(renderedStage)) {
            renderedStage = stage;
            if (ValueAnimator.areAnimatorsEnabled()) {
                count.setAlpha(.45f);
                count.animate().alpha(1f).setDuration(190).start();
            }
        }
        linkOptions.setVisibility(paired || resetting ? View.GONE : View.VISIBLE);
        dashboard.setVisibility(paired && !resetting ? View.VISIBLE : View.GONE);
        controls.setVisibility(paired && !resetting ? View.VISIBLE : View.GONE);
        uptimePanel.setVisibility(paired && !resetting ? View.VISIBLE : View.GONE);
        startControl.setEnabled(!active);
        startControl.setAlpha(active ? .44f : 1f);
        stopControl.setEnabled(active);
        stopControl.setAlpha(active ? 1f : .42f);
        startQr.setVisibility(active ? View.GONE : View.VISIBLE);
        startCode.setVisibility(active ? View.GONE : View.VISIBLE);
        stop.setVisibility(active ? View.VISIBLE : View.GONE);
        remove.setVisibility(!resetting && (paired || credentials().getParentFile().isDirectory()) ? View.VISIBLE : View.GONE);
        if (paired && !resetting) {
            updateStats(active, state);
            updateDashboard(active);
        }
        String image = paired ? "" : state.optString("qr");
        String code = paired ? "" : state.optString("code");
        pairing.setVisibility(image.isEmpty() && code.isEmpty() ? View.GONE : View.VISIBLE);
        qr.setVisibility(image.isEmpty() ? View.GONE : View.VISIBLE);
        pairCode.setVisibility(code.isEmpty() ? View.GONE : View.VISIBLE);
        if (!image.isEmpty() && !image.equals(renderedPair)) {
            byte[] png = Base64.decode(image, Base64.DEFAULT);
            Bitmap bitmap = BitmapFactory.decodeByteArray(png, 0, png.length);
            qr.setImageBitmap(bitmap);
        }
        if (!code.isEmpty()) pairCode.setText(code + "   ·   Copiar");
        pairTitle.setText(image.isEmpty() ? "Código de vinculación" : "WhatsApp · Dispositivos vinculados");
        renderedPair = image.isEmpty() ? code : image;
    }
}
