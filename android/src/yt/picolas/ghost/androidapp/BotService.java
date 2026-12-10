package yt.picolas.ghost.androidapp;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Context;
import android.content.Intent;
import android.content.pm.ServiceInfo;
import android.os.Build;
import android.os.Handler;
import android.os.Looper;
import android.os.IBinder;
import android.os.SystemClock;
import java.io.BufferedReader;
import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStreamReader;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.util.ArrayDeque;
import java.util.ArrayList;
import java.util.Collections;
import java.util.HashMap;
import java.util.List;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.locks.ReentrantLock;
import java.util.function.BooleanSupplier;
import org.json.JSONObject;
import org.json.JSONArray;
import java.util.Map;
import java.util.zip.ZipEntry;
import java.util.zip.ZipInputStream;

public final class BotService extends Service {
    private static final String CHANNEL = "ghost_connection";
    private static final String PAIRING_CHANNEL = "ghost_pairing";
    private final Handler pairingHandler = new Handler(Looper.getMainLooper());
    private final Map<String, Long> pairingNotices = new HashMap<>();
    private final Runnable pairingPoll = this::checkPairingNotices;
    private static final Object INSTALL_LOCK = new Object();
    private static final ReentrantLock ENGINE_LOCK = new ReentrantLock();
    private static final ArrayDeque<String> LOG = new ArrayDeque<>();
    static volatile boolean running;
    static volatile boolean resettingSession;
    static volatile long startedAtElapsed;
    static volatile String localStatus = "idle";
    static volatile String localError = "";
    static volatile int revision;
    private volatile Process child;
    private volatile boolean closing;
    private volatile int generation;
    private static volatile DuckLocal localDuck;

    static File botDirectory(Context context) {
        return new File(context.getFilesDir(), "bot-v31");
    }

    static File workDirectory(Context context) {
        return new File(context.getFilesDir(), "workspace");
    }

    static void resetMainSession(Context context) {
        if (resettingSession) return;
        resettingSession = true;
        Context app = context.getApplicationContext();
        File auth = SessionFiles.mainAuthDirectory(workDirectory(app));
        app.stopService(new Intent(app, BotService.class));
        new Thread(() -> {
            try {
                if (!ENGINE_LOCK.tryLock(20, TimeUnit.SECONDS)) {
                    throw new IOException("El motor todavía se está deteniendo.");
                }
                try {
                    SessionFiles.erase(auth);
                    localError = "";
                    localStatus = "idle";
                } finally {
                    ENGINE_LOCK.unlock();
                }
            } catch (Exception error) {
                localError = "No se pudo borrar la sesión principal. Intentá de nuevo.";
                localStatus = "error";
                log(error.toString());
            } finally {
                resettingSession = false;
            }
        }, "ghost-reset-session").start();
    }

    static synchronized String readLog() { return String.join("\n", LOG); }
    static synchronized void clearLog() { LOG.clear(); revision++; }

    private static synchronized void log(String line) {
        if (LOG.size() >= 220) LOG.removeFirst();
        LOG.addLast(line.length() > 1200 ? line.substring(0, 1200) : line);
        revision++;
    }

    @Override public IBinder onBind(Intent intent) { return null; }

    @Override public int onStartCommand(Intent intent, int flags, int id) {
        if (intent == null || "stop".equals(intent.getAction())) {
            stopSelf();
            return START_NOT_STICKY;
        }
        if (running) return START_NOT_STICKY;
        if (resettingSession) {
            stopSelf();
            return START_NOT_STICKY;
        }

        NotificationManager manager = getSystemService(NotificationManager.class);
        manager.createNotificationChannel(new NotificationChannel(CHANNEL, "Bot de WhatsApp", NotificationManager.IMPORTANCE_LOW));
        PendingIntent open = PendingIntent.getActivity(this, 0, new Intent(this, MainActivity.class), PendingIntent.FLAG_IMMUTABLE);
        PendingIntent stop = PendingIntent.getService(this, 1, new Intent(this, BotService.class).setAction("stop"), PendingIntent.FLAG_IMMUTABLE);
        Notification note = new Notification.Builder(this, CHANNEL)
            .setSmallIcon(R.drawable.ghost).setContentTitle("Ghost Bot")
            .setContentText("El servicio del bot está activo").setContentIntent(open).setOngoing(true)
            .addAction(new Notification.Action.Builder(null, "Detener", stop).build()).build();
        if (Build.VERSION.SDK_INT >= 34) startForeground(21, note, ServiceInfo.FOREGROUND_SERVICE_TYPE_SPECIAL_USE);
        else startForeground(21, note);

        startedAtElapsed = SystemClock.elapsedRealtime();
        running = true;
        closing = false;
        localStatus = "starting";
        localError = "";
        try { localDuck = new DuckLocal(this); }
        catch (Exception error) { log("Duck.ai local no se pudo iniciar."); }
        String phone = intent.getStringExtra("phone");
        String mode = intent.getStringExtra("mode");
        int token = ++generation;
        new Thread(() -> runEngine(token, mode, phone), "ghost-node").start();
        pairingHandler.postDelayed(pairingPoll, 2500);
        return START_NOT_STICKY;
    }

    private static int noticeId(String phone) {
        return 0x20000000 | (phone.hashCode() & 0x1fffffff);
    }

    private void checkPairingNotices() {
        if (closing) return;
        pairingHandler.postDelayed(pairingPoll, 2500);
        if (Build.VERSION.SDK_INT >= 33 &&
                checkSelfPermission(android.Manifest.permission.POST_NOTIFICATIONS)
                != android.content.pm.PackageManager.PERMISSION_GRANTED) return;

        File snapshot = new File(workDirectory(this), "subbots.json");
        if (!snapshot.isFile()) return;
        try {
            JSONArray subbots = new JSONObject(new String(
                Files.readAllBytes(snapshot.toPath()), StandardCharsets.UTF_8)).optJSONArray("subbots");
            if (subbots == null) return;
            NotificationManager manager = getSystemService(NotificationManager.class);
            Map<String, Long> live = new HashMap<>();
            for (int i = 0; i < subbots.length(); i++) {
                JSONObject subbot = subbots.optJSONObject(i);
                if (subbot == null || !"pairing_code_ready".equals(subbot.optString("status"))) continue;
                String phone = subbot.optString("phone");
                long changed = subbot.optLong("updatedAt");
                long age = System.currentTimeMillis() - changed;
                if (!phone.matches("[1-9][0-9]{7,14}") || age < 0 || age >= 60000) continue;
                live.put(phone, changed);
                if (Long.valueOf(changed).equals(pairingNotices.get(phone))) continue;

                manager.createNotificationChannel(new NotificationChannel(PAIRING_CHANNEL,
                    "Vinculación de subbots", NotificationManager.IMPORTANCE_HIGH));
                PendingIntent open = PendingIntent.getActivity(this, 0, new Intent(this, MainActivity.class),
                    PendingIntent.FLAG_IMMUTABLE);
                Notification note = new Notification.Builder(this, PAIRING_CHANNEL)
                    .setSmallIcon(R.drawable.ghost)
                    .setContentTitle("Código de subbot listo")
                    .setContentText("Revisá el chat de WhatsApp donde pediste .code.")
                    .setContentIntent(open)
                    .setVisibility(Notification.VISIBILITY_PRIVATE)
                    .setTimeoutAfter(60000 - age)
                    .setAutoCancel(true)
                    .build();
                manager.notify(noticeId(phone), note);
                pairingNotices.put(phone, changed);
            }
            for (String phone : new ArrayList<>(pairingNotices.keySet())) {
                if (live.containsKey(phone)) continue;
                manager.cancel(noticeId(phone));
                pairingNotices.remove(phone);
            }
        } catch (Exception ignored) {
            // The engine may be starting or replacing its snapshot.
        }
    }

    private void runEngine(int token, String mode, String phone) {
        ENGINE_LOCK.lock();
        try {
            if (!closing && !resettingSession && generation == token) execute(token, mode, phone);
        } finally {
            try {
                if (child != null && child.isAlive()) {
                    child.destroyForcibly();
                    child.waitFor();
                }
            } catch (InterruptedException error) {
                Thread.currentThread().interrupt();
            } finally {
                ENGINE_LOCK.unlock();
            }
        }
    }

    private void execute(int token, String mode, String phone) {
        File work = workDirectory(this);
        File bot = botDirectory(this);
        try {
            Files.createDirectories(work.toPath());
            Files.deleteIfExists(new File(work, "status.json").toPath());
            Files.deleteIfExists(new File(work, "stats.json").toPath());
            Files.deleteIfExists(new File(work, "subbots.json").toPath());
            prepareBot(this, bot, () -> closing || resettingSession || generation != token);
            if (closing || resettingSession || generation != token) return;
            while (!closing && !resettingSession && generation == token) {
                ProcessBuilder builder = nodeProcess(this, bot, "boot.js");
                Map<String, String> env = builder.environment();
                env.put("LOGIN_METHOD", "resume".equals(mode) ? "resume" : "code".equals(mode) ? "code" : "qr");
                if (phone != null) env.put("PHONE_NUMBER", phone);
                log("Iniciando Node.js y Baileys…");
                Process launched = builder.start();
                child = launched;
                if (closing || resettingSession || generation != token) {
                    launched.destroyForcibly();
                    return;
                }
                try (BufferedReader reader = new BufferedReader(new InputStreamReader(launched.getInputStream(), StandardCharsets.UTF_8))) {
                    String line;
                    while ((line = reader.readLine()) != null) {
                        if (closing || generation != token) return;
                        log(line.replaceAll("\\u001B\\[[;\\d]*m", ""));
                    }
                }
                int exit = launched.waitFor();
                if (closing || resettingSession || generation != token) return;
                if (exit != 75) {
                    localStatus = "error";
                    localError = "El motor se cerró (código " + exit + "). Revisá la consola.";
                    log(localError);
                    break;
                }
                log("Reiniciando el motor para aplicar la actualización firmada…");
                mode = "resume";
                phone = null;
            }
        } catch (Exception error) {
            if (closing || generation != token) return;
            localStatus = "error";
            localError = "No se pudo iniciar el motor. Revisá la consola.";
            log(error.toString());
        } finally {
            if (!closing && generation == token) {
                new android.os.Handler(getMainLooper()).post(() -> {
                    if (generation == token && !closing) stopSelf();
                });
            }
        }
    }

    private static ProcessBuilder nodeProcess(Context context, File bot, String script, String... args)
            throws IOException {
        File work = workDirectory(context);
        File temp = new File(context.getCacheDir(), "media");
        Files.createDirectories(work.toPath());
        Files.createDirectories(temp.toPath());
        File nativeLibs = new File(context.getApplicationInfo().nativeLibraryDir);
        List<String> command = new ArrayList<>();
        Collections.addAll(command, new File(nativeLibs, "libghost_node.so").getAbsolutePath(),
            "--max-http-header-size=65536", new File(bot, script).getAbsolutePath());
        Collections.addAll(command, args);
        ProcessBuilder builder = new ProcessBuilder(command).directory(work).redirectErrorStream(true);
        Map<String, String> env = builder.environment();
        env.put("HOME", work.getAbsolutePath());
        env.put("TMPDIR", temp.getAbsolutePath());
        env.put("LD_LIBRARY_PATH", nativeLibs.getAbsolutePath());
        env.put("NODE_EXTRA_CA_CERTS", new File(bot, "native/ca.pem").getAbsolutePath());
        env.put("SSL_CERT_FILE", new File(bot, "native/ca.pem").getAbsolutePath());
        env.put("GHOST_ANDROID_STATE", work.getAbsolutePath());
        DuckLocal duck = localDuck;
        env.put("GHOST_DUCK_LOCAL", duck != null ? duck.directory() : "");
        env.put("GHOST_FFMPEG", new File(nativeLibs, "libghost_ffmpeg.so").getAbsolutePath());
        env.put("GHOST_FFPROBE", new File(nativeLibs, "libghost_ffprobe.so").getAbsolutePath());
        env.put("GHOST_WEBPMUX", new File(nativeLibs, "libghost_webpmux.so").getAbsolutePath());
        env.put("GHOST_DWEBP", new File(nativeLibs, "libghost_dwebp.so").getAbsolutePath());
        return builder;
    }

    static JSONObject checkUpdate(Context context) throws Exception {
        if (!running && ENGINE_LOCK.tryLock()) {
            try {
                if (!running) {
                    File bot = botDirectory(context);
                    prepareBot(context, bot, () -> Thread.currentThread().isInterrupted());
                    Process check = nodeProcess(context, bot, "boot.js", "--check-update").start();
                    try {
                        if (!check.waitFor(30, TimeUnit.SECONDS) || check.exitValue() != 0) {
                            throw new IOException("El motor no completó la búsqueda.");
                        }
                        try (BufferedReader reader = new BufferedReader(new InputStreamReader(check.getInputStream(), StandardCharsets.UTF_8))) {
                            for (String line; (line = reader.readLine()) != null;) {
                                if (line.startsWith("{") && line.endsWith("}")) return new JSONObject(line);
                            }
                        }
                        throw new IOException("El motor no informó la revisión.");
                    } finally {
                        if (check.isAlive()) check.destroyForcibly();
                    }
                }
            } finally {
                ENGINE_LOCK.unlock();
            }
        }
        if (!running) throw new IOException("El motor todavía se está deteniendo.");
        File work = workDirectory(context);
        Files.createDirectories(work.toPath());
        File request = new File(work, "update-request");
        File response = new File(work, "update-result.json");
        File temporary = File.createTempFile("update-request-", ".tmp", work);
        String id = java.util.UUID.randomUUID().toString();
        try {
            Files.write(temporary.toPath(), id.getBytes(StandardCharsets.UTF_8));
            Files.move(temporary.toPath(), request.toPath(), java.nio.file.StandardCopyOption.ATOMIC_MOVE,
                java.nio.file.StandardCopyOption.REPLACE_EXISTING);
            long deadline = SystemClock.elapsedRealtime() + 45_000;
            while (running && SystemClock.elapsedRealtime() < deadline) {
                if (response.isFile()) {
                    JSONObject result = new JSONObject(new String(Files.readAllBytes(response.toPath()), StandardCharsets.UTF_8));
                    if (id.equals(result.optString("id"))) return result;
                }
                Thread.sleep(250);
            }
            throw new IOException("El motor no respondió a tiempo.");
        } finally {
            Files.deleteIfExists(temporary.toPath());
            Files.deleteIfExists(request.toPath());
        }
    }

    static JSONObject runAiProbe(Context context, String provider) throws Exception {
        File bot = botDirectory(context);
        prepareBot(context, bot, () -> Thread.currentThread().isInterrupted());
        Process probe = nodeProcess(context, bot, "utils/aiProbe.js", provider).start();
        try {
            if (!probe.waitFor(55, TimeUnit.SECONDS)) {
                return new JSONObject().put("status", "timeout").put("detail", "La prueba tardó demasiado.");
            }
            try (BufferedReader reader = new BufferedReader(new InputStreamReader(probe.getInputStream(), StandardCharsets.UTF_8))) {
                String line;
                while ((line = reader.readLine()) != null) {
                    if (line.startsWith("{") && line.endsWith("}")) return new JSONObject(line);
                }
            }
            return new JSONObject().put("status", "unavailable").put("detail", "No se pudo completar la prueba.");
        } finally {
            if (probe.isAlive()) probe.destroyForcibly();
        }
    }

    private static void prepareBot(Context context, File bot, BooleanSupplier canceled) throws IOException {
        synchronized (INSTALL_LOCK) {
            File ready = new File(bot, ".installed");
            if (ready.isFile()) return;
            Files.createDirectories(bot.toPath());
            try (ZipInputStream zip = new ZipInputStream(context.getAssets().open("bot.zip"))) {
                String base = bot.getCanonicalPath() + File.separator;
                byte[] block = new byte[65536];
                for (ZipEntry entry; (entry = zip.getNextEntry()) != null;) {
                    if (canceled.getAsBoolean()) throw new IOException("Instalación interrumpida");
                    File file = new File(bot, entry.getName());
                    if (!file.getCanonicalPath().startsWith(base)) throw new IOException("Archivo fuera del directorio");
                    if (entry.isDirectory()) {
                        Files.createDirectories(file.toPath());
                    } else {
                        Files.createDirectories(file.getParentFile().toPath());
                        try (FileOutputStream target = new FileOutputStream(file)) {
                            for (int size; (size = zip.read(block)) > 0;) target.write(block, 0, size);
                        }
                    }
                }
            }
            if (!new File(bot, "boot.js").isFile()) throw new IOException("Falta el motor del bot");
            if (!ready.createNewFile() && !ready.exists()) throw new IOException("No se pudo guardar la instalación");
        }
    }

    @Override public void onDestroy() {
        closing = true;
        generation++;
        pairingHandler.removeCallbacks(pairingPoll);
        NotificationManager manager = getSystemService(NotificationManager.class);
        for (String phone : pairingNotices.keySet()) manager.cancel(noticeId(phone));
        pairingNotices.clear();
        DuckLocal duck = localDuck;
        localDuck = null;
        if (duck != null) duck.close();
        if (child != null) child.destroyForcibly();
        running = false;
        startedAtElapsed = 0;
        if (!"error".equals(localStatus)) {
            localStatus = "idle";
            localError = "";
        }
        File status = new File(workDirectory(this), "status.json");
        status.delete();
        stopForeground(STOP_FOREGROUND_REMOVE);
        super.onDestroy();
    }
}
