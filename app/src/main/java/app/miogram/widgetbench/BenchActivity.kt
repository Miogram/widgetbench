/*
 * widgetbench: a benchmark of the NeonJS JavaScript engine running Telegram-style bot widgets on Android.
 * Copyright (C) 2026 the widgetbench authors
 *
 * This program is free software: you can redistribute it and/or modify it under the terms of the GNU General Public
 * License as published by the Free Software Foundation, either version 3 of the License, or (at your option) any later
 * version. This program is distributed in the hope that it will be useful, but WITHOUT ANY WARRANTY; without even the
 * implied warranty of MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE. See the GNU General Public License for more
 * details. You should have received a copy of the GNU General Public License along with this program. If not, see
 * <https://www.gnu.org/licenses/>.
 */
package app.miogram.widgetbench

import android.app.Activity
import android.app.ActivityManager
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.content.ServiceConnection
import android.graphics.Typeface
import android.os.Build
import android.os.Bundle
import android.os.Debug
import android.os.IBinder
import android.os.Parcel
import android.os.SystemClock
import android.util.Log
import android.view.Gravity
import android.view.ViewGroup
import android.view.WindowInsets
import android.view.ViewGroup.LayoutParams.MATCH_PARENT
import android.view.ViewGroup.LayoutParams.WRAP_CONTENT
import android.widget.Button
import android.widget.LinearLayout
import android.widget.ScrollView
import android.widget.TextView
import dev.mooner.neonjs.NeonContext
import java.util.Locale
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit

/**
 * widgetbench: one "Run" runs every phase and shows a plain-text report ("Share" sends it). Also launchable with
 * `adb shell am start -n app.miogram.widgetbench/.BenchActivity --ez autorun true`; every report line also goes to
 * logcat (tag WIDGETBENCH) and the run ends with the line DONE.
 */
class BenchActivity : Activity() {
    private lateinit var out: TextView
    private lateinit var run: Button
    private lateinit var share: Button
    private val report = StringBuilder()
    @Volatile private var running = false

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        Clocks.cpuNanos = { Debug.threadCpuTimeNanos() }
        Clocks.allocBytes = { 0L }
        Engines.preludeSource = asset("stub/prelude.js")
        val pad = (16 * resources.displayMetrics.density).toInt()
        run = Button(this).apply { text = "Run"; setOnClickListener { start() } }
        share = Button(this).apply { text = "Share"; isEnabled = false; setOnClickListener { shareReport() } }
        val licences = Button(this).apply { text = "Licences"; setOnClickListener { if (!running) out.text = asset("licenses/NOTICES.txt") } }
        out = TextView(this).apply {
            typeface = Typeface.MONOSPACE; textSize = 12f; setTextIsSelectable(true); setPadding(pad, pad, pad, pad)
            text = "widgetbench — a benchmark of the NeonJS ${BuildInfo.ENGINE} JavaScript engine running Telegram-style widgets in a sandbox.\nFree software under the GNU GPL v3; tap Licences for details.\n\nTap Run (bottom). It takes about 1–4 minutes; keep the screen on and the phone idle (no other apps running).\n\n" + deviceInfo()
        }
        val scroll = ScrollView(this).apply { addView(out, ViewGroup.LayoutParams(MATCH_PARENT, WRAP_CONTENT)) }
        // the buttons sit in a bar that is always on screen, below the scrolling report
        val bar = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL; gravity = Gravity.CENTER; setPadding(pad, pad / 2, pad, pad / 2)
            addView(run, LinearLayout.LayoutParams(0, WRAP_CONTENT, 1f).apply { marginEnd = pad / 2 })
            addView(share, LinearLayout.LayoutParams(0, WRAP_CONTENT, 1f).apply { marginStart = pad / 2; marginEnd = pad / 2 })
            addView(licences, LinearLayout.LayoutParams(0, WRAP_CONTENT, 1f).apply { marginStart = pad / 2 })
        }
        val root = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            addView(scroll, LinearLayout.LayoutParams(MATCH_PARENT, 0, 1f))
            addView(bar, LinearLayout.LayoutParams(MATCH_PARENT, WRAP_CONTENT))
        }
        // edge-to-edge (forced for targetSdk 35+ on Android 15+): keep the report and the bar clear of the status bar,
        // the display cutout and the navigation/gesture bar; below Android 15 the insets arrive already consumed
        root.setOnApplyWindowInsetsListener { v, insets ->
            val i = insets.getInsets(WindowInsets.Type.systemBars() or WindowInsets.Type.displayCutout())
            v.setPadding(i.left, i.top, i.right, i.bottom)
            WindowInsets.CONSUMED
        }
        setContentView(root)
        if (intent.getBooleanExtra("autorun", false)) start()
    }

    private object BuildInfo { const val ENGINE = BuildConfig.NEONJS_VERSION + " (interpreter)" }

    private fun deviceInfo(): String {
        val am = getSystemService(ActivityManager::class.java)
        val mi = ActivityManager.MemoryInfo().also { am.getMemoryInfo(it) }
        return buildString {
            appendLine("Device:   ${Build.MANUFACTURER} ${Build.MODEL} (${Build.DEVICE})")
            appendLine("SoC:      ${Build.SOC_MANUFACTURER} ${Build.SOC_MODEL}")
            appendLine("Android:  ${Build.VERSION.RELEASE} (API ${Build.VERSION.SDK_INT}), ${Build.SUPPORTED_ABIS.firstOrNull()}")
            appendLine("CPU:      ${Runtime.getRuntime().availableProcessors()} cores")
            appendLine("RAM:      ${mi.totalMem / 1048576} MB total, ${mi.availMem / 1048576} MB free, lowRam=${am.isLowRamDevice}, heap class ${am.memoryClass} MB, max heap ${Runtime.getRuntime().maxMemory() / 1048576} MB")
            appendLine("Build:    ${Build.FINGERPRINT}")
        }
    }

    private fun line(s: String = "") {
        report.appendLine(s)
        Log.i("WIDGETBENCH", s)
        val text = report.toString()
        runOnUiThread { out.text = text }
    }

    private fun start() {
        if (running) return
        running = true
        run.isEnabled = false; share.isEnabled = false
        report.setLength(0)
        line("widgetbench ${BuildConfig.VERSION_NAME} — NeonJS ${BuildInfo.ENGINE}, budgets: 500 ms/task, 64 MB alloc/task, depth 1000, engine thread stack 1 MB")
        line(deviceInfo())
        Thread(null, {
            val t0 = SystemClock.elapsedRealtime()
            for ((name, phase) in listOf<Pair<String, () -> Unit>>("fresh app process" to ::freshAppProcess, "per-widget cold start" to ::coldStarts,
                "memory" to ::memory, "animation CPU" to ::anim, "isolated process" to ::isolated, "watchdog" to ::watchdog)) {
                try { phase() } catch (t: Throwable) { line("!! $name failed: ${Log.getStackTraceString(t).take(800)}") }
            }
            line()
            line("Done in ${(SystemClock.elapsedRealtime() - t0) / 1000} s.")
            Log.i("WIDGETBENCH", "DONE")
            running = false
            runOnUiThread { run.isEnabled = true; share.isEnabled = true }
        }, "wb-bench", 1024 * 1024).start()
    }

    private fun shareReport() {
        startActivity(Intent.createChooser(Intent(Intent.ACTION_SEND).apply {
            type = "text/plain"
            putExtra(Intent.EXTRA_SUBJECT, "widgetbench ${Build.MANUFACTURER} ${Build.MODEL}")
            putExtra(Intent.EXTRA_TEXT, report.toString())
        }, "Share results"))
    }

    private fun f(v: Double) = String.format(Locale.ROOT, "%.1f", v)
    private fun pct(l: List<Double>, q: Double): Double = l.sorted().let { it[minOf(it.size - 1, (it.size * q).toInt())] }
    private fun asset(path: String) = assets.open(path).readBytes().toString(Charsets.UTF_8)
    /** Built-in samples first, then Telegram's corpus widgets if scripts/fetch-corpus.sh fetched them before the build. */
    private val widgets by lazy { asset("lists/widgets.txt").lines().filter { it.isNotBlank() } }
    private fun w(i: Int) = widgets[i % widgets.size]

    // ---- in the app process -------------------------------------------------------------------------------------------

    private var engineBuiltHere = false
    private val engine by lazy { engineBuiltHere = true; Engines.widgetEngine(Budgets()) }
    private var freshDone = false

    private fun freshAppProcess() {
        line(); line("== First widget in a fresh process (this app process)")
        if (freshDone) { line("   (skipped: the engine already ran in this process; force-stop the app for a cold number — the isolated-process section below always measures fresh processes)"); return }
        val t0 = System.nanoTime()
        val e = engine
        val build = (System.nanoTime() - t0) / 1e6
        val r = Driver(e, 1).run(w(4), asset(w(4)))
        freshDone = true
        line("   engine build ${f(build)} ms; new context ${f(r.timings["newContext"]!!)} ms; stub prelude ${f(r.timings["prelude"]!!)} ms; parse+run ${f(r.timings["scripts"]!!)} ms")
        line("   => first widget ready in ${f(build + r.timings["coldStart"]!!)} ms (process up ${SystemClock.elapsedRealtime() - android.os.Process.getStartElapsedRealtime()} ms before Run)")
    }

    private fun coldStarts() {
        line(); line("== Per-widget cold start, warm process (new context + prelude + parse + first run + first frame)")
        val e = engine
        Driver(e, 1).run("warm-up", asset(w(0)))
        val all = ArrayList<Double>(); val scripts = ArrayList<Double>(); val perWidget = HashMap<String, Double>()
        val stops = LinkedHashSet<String>()
        repeat(3) {
            for (id in widgets) {
                val r = Driver(e, 1).run(id, asset(id))
                val c = r.timings["coldStart"] ?: continue
                all.add(c); scripts.add(r.timings["scripts"] ?: 0.0)
                perWidget[id] = minOf(perWidget[id] ?: Double.MAX_VALUE, c)
                if (r.stopOutcome != null) stops.add("$id: ${r.stopOutcome} at ${r.stoppedAt}")
                if (r.hostFailures.isNotEmpty()) stops.add("$id: HOST ${r.hostFailures.first().take(120)}")
            }
        }
        line("   ${widgets.size} widgets (${widgets.count { it.startsWith("samples/") }} built-in samples, ${widgets.count { it.startsWith("corpus/") }} from Telegram's corpus) x 3: median ${f(pct(all, .5))} ms, p90 ${f(pct(all, .9))} ms, max ${f(all.max())} ms")
        line("   parse+first run alone: median ${f(pct(scripts, .5))} ms, p90 ${f(pct(scripts, .9))} ms, max ${f(scripts.max())} ms")
        line("   slowest (best of 3): " + perWidget.entries.sortedByDescending { it.value }.take(4).joinToString("; ") { "${it.key.substringAfterLast('/')} ${f(it.value)}" })
        line("   budget stops / host failures: " + if (stops.isEmpty()) "none" else stops.joinToString("; "))
    }

    private fun boot(id: String): NeonContext {
        val c = engine.newContext()
        c.eval(Engines.prelude, "prelude.js")
        c["__html"] = asset(id)
        c.eval("__boot(__html)")
        for (s in Json.parseStringArray(c.eval("__scripts()").asString())) try { c.eval(s) } catch (_: Throwable) {}
        try { c.eval("__fireLoad()") } catch (_: Throwable) {}
        for (i in 0 until 60) try { c.eval("__tick(16)") } catch (_: Throwable) {}
        return c
    }

    private fun heapUsed(): Long {
        repeat(3) { Runtime.getRuntime().gc(); System.runFinalization(); Thread.sleep(150) }
        return Runtime.getRuntime().totalMemory() - Runtime.getRuntime().freeMemory()
    }

    private fun pssKB(): Long = Debug.MemoryInfo().also { Debug.getMemoryInfo(it) }.totalPss.toLong()

    private fun memory() {
        line(); line("== Memory per live widget (20 widgets booted, 60 frames each, kept alive)")
        boot(w(1)).close()
        val ids = widgets.filter { !it.contains("orbits") }
        val h0 = heapUsed(); val p0 = pssKB()
        val live = ArrayList<NeonContext>()
        for (i in 0 until 20) live.add(boot(ids[i % ids.size]))
        val h1 = heapUsed(); val p1 = pssKB()
        live.forEach { it.close() }
        live.clear()
        val h2 = heapUsed()
        line("   Java heap +${f((h1 - h0) / 1048576.0)} MB, PSS +${f((p1 - p0) / 1024.0)} MB => ${f((h1 - h0) / 1024.0 / 20)} KB heap, ${f((p1 - p0) / 20.0)} KB PSS per widget")
        line("   after closing all 20: heap ${f((h2 - h0) / 1048576.0)} MB above the start")
    }

    private fun anim() {
        line(); line("== Animated widgets at 60 Hz for 10 s (engine thread CPU; the 300 ms/s budget is 30 % of a core)")
        for (id in listOf("samples/raf-bars.html", "samples/canvas-spinner.html")) {
            val c = boot(id)
            val frames = ArrayList<Double>()
            var stops = 0
            val c0 = Debug.threadCpuTimeNanos(); val w0 = System.nanoTime()
            var next = w0
            for (fr in 0 until 600) {
                val t = System.nanoTime()
                try { c.eval("__tick(16)") } catch (_: dev.mooner.neonjs.NeonTerminatedException) { stops++ } catch (_: Throwable) {}
                frames.add((System.nanoTime() - t) / 1e6)
                next += 16_666_667
                val sleep = next - System.nanoTime()
                if (sleep > 0) Thread.sleep(sleep / 1_000_000, (sleep % 1_000_000).toInt())
            }
            val cpuMs = (Debug.threadCpuTimeNanos() - c0) / 1e6
            val wallS = (System.nanoTime() - w0) / 1e9
            c.close()
            line("   ${id.substringAfterLast('/')}: ${f(cpuMs / wallS / 10)} % of a core (${f(cpuMs / wallS)} ms/s); frame median ${f(pct(frames, .5))} ms, p95 ${f(pct(frames, .95))} ms, max ${f(frames.max())} ms; stops $stops")
        }
    }

    // ---- the isolated process -------------------------------------------------------------------------------------

    private class Conn : ServiceConnection {
        @Volatile var binder: IBinder? = null
        @Volatile var connectedAt = 0L
        val latch = CountDownLatch(1)
        @Volatile var diedAt = 0L
        val died = CountDownLatch(1)
        override fun onServiceConnected(name: ComponentName, service: IBinder) {
            connectedAt = SystemClock.elapsedRealtimeNanos(); binder = service
            try { service.linkToDeath({ diedAt = SystemClock.elapsedRealtimeNanos(); died.countDown() }, 0) } catch (_: Throwable) { died.countDown() }
            latch.countDown()
        }
        override fun onServiceDisconnected(name: ComponentName) {}
    }

    private var seq = 0
    private fun bind(): Pair<Conn, Long> {
        val conn = Conn()
        val t0 = SystemClock.elapsedRealtimeNanos()
        bindIsolatedService(Intent(this, WidgetEngineService::class.java), Context.BIND_AUTO_CREATE, "w${seq++}", mainExecutor, conn)
        check(conn.latch.await(30, TimeUnit.SECONDS)) { "bind timed out" }
        return conn to t0
    }

    private fun call(b: IBinder, code: Int, write: (Parcel) -> Unit = {}, read: (Parcel) -> Any?): Any? {
        val d = Parcel.obtain(); val r = Parcel.obtain()
        try { write(d); b.transact(code, d, r, 0); return read(r) } finally { d.recycle(); r.recycle() }
    }

    private fun runRemote(b: IBinder, id: String): Map<*, *> =
        Json.parse(call(b, WidgetEngineService.RUN_ASSET, { it.writeString(id); it.writeInt(1) }) { it.readString() } as String) as Map<*, *>

    private fun isolated() {
        line(); line("== Isolated process (android:isolatedProcess, a new process per bind)")
        val bindMs = ArrayList<Double>(); val firstMs = ArrayList<Double>(); val pss = ArrayList<Double>()
        for (i in 0 until 5) {
            val (conn, t0) = bind()
            bindMs.add((conn.connectedAt - t0) / 1e6)
            val t = System.nanoTime()
            val r = runRemote(conn.binder!!, w(4 + i))
            firstMs.add((System.nanoTime() - t) / 1e6)
            val mem = Json.parse(call(conn.binder!!, WidgetEngineService.MEM) { it.readString() } as String) as Map<*, *>
            pss.add((mem["pssKB"] as Double) / 1024)
            if ((r["host"] as? List<*>)?.isNotEmpty() == true) line("   !! remote host failure: ${r["host"]}")
            unbindService(conn)
            conn.died.await(5, TimeUnit.SECONDS)
        }
        line("   start + bind (bindIsolatedService -> connected): " + bindMs.joinToString(", ") { f(it) } + " ms")
        line("   first widget in the new process (engine init + context + prelude + run, incl. IPC): " + firstMs.joinToString(", ") { f(it) } + " ms")
        line("   PSS of the process after one widget: " + pss.joinToString(", ") { f(it) } + " MB")
        val (conn, _) = bind()
        val b = conn.binder!!
        repeat(300) { call(b, WidgetEngineService.PING) { it.readLong() } }
        val rtt = (0 until 3000).map { val t = System.nanoTime(); call(b, WidgetEngineService.PING) { it.readLong() }; (System.nanoTime() - t) / 1e3 }
        call(b, WidgetEngineService.OPEN, { it.writeString(asset("samples/raf-bars.html")) }) { it.readDouble() }
        val ticks = (0 until 600).map { val t = System.nanoTime(); call(b, WidgetEngineService.TICK) { it.readLong(); it.readLong() }; (System.nanoTime() - t) / 1e3 }
        line("   Binder round trip (empty): median ${f(pct(rtt, .5))} µs, p90 ${f(pct(rtt, .9))} µs, p99 ${f(pct(rtt, .99))} µs")
        line("   one animation frame over IPC (tick + reply): median ${f(pct(ticks, .5))} µs, p95 ${f(pct(ticks, .95))} µs")
        unbindService(conn)
    }

    /** 5 attack cases; any that runs past 500 ms + 500 ms slack is killed by unbinding, as a widget host's watchdog would. */
    private fun watchdog() {
        line(); line("== Watchdog: 5 attack cases in the isolated process (deadline 1000 ms = 500 ms budget + 500 ms slack)")
        var conn = bind().first
        for (name in assets.list("attacks")!!.sorted()) {
            val b = conn.binder!!
            var res: Map<*, *>? = null
            val t0 = System.nanoTime()
            val worker = Thread { try { res = Json.parse(call(b, WidgetEngineService.RUN_ASSET, { it.writeString("attacks/$name"); it.writeInt(5) }) { it.readString() } as String) as Map<*, *> } catch (t: Throwable) { res = mapOf("transactError" to t.toString()) } }
            worker.start(); worker.join(1000)
            if (!worker.isAlive) {
                val r = res!!
                val how = when {
                    r["transactError"] != null -> "process died: ${r["transactError"]}"
                    (r["host"] as? List<*>)?.isNotEmpty() == true -> "HOST FAILURE ${r["host"]}"
                    r["stop"] != null -> "stopped by the engine (${r["stop"]}): the script's eval ran ${f((r["maxStepMs"] as? Double) ?: -1.0)} ms of its 500 ms budget; setup before it (context + prelude + boot) ${f(((r["timings"] as? Map<*, *>)?.let { (it["newContext"] as Double) + (it["prelude"] as Double) + (it["boot"] as Double) }) ?: -1.0)} ms"
                    else -> "ended: ${(r["evalErrors"] as? List<*>)?.joinToString() ?: "ok"}"
                }
                line("   ${name.removeSuffix(".js")}: ${f((System.nanoTime() - t0) / 1e6)} ms, $how")
                continue
            }
            val tKill = SystemClock.elapsedRealtimeNanos()
            unbindService(conn)
            val dead = conn.died.await(10, TimeUnit.SECONDS)
            val killMs = (conn.diedAt - tKill) / 1e6
            worker.join(5000)
            val (fresh, tBind) = bind()
            val replaceMs = (fresh.connectedAt - tBind) / 1e6
            val ok = try { runRemote(fresh.binder!!, w(5))["stop"] == null } catch (_: Throwable) { false }
            line("   ${name.removeSuffix(".js")}: still running at 1000 ms -> killed in ${if (dead) f(killMs) else ">10000"} ms, new process bound in ${f(replaceMs)} ms, new process runs a widget: ${if (ok) "yes" else "NO"}")
            conn = fresh
        }
        unbindService(conn)
        line("   app process alive: yes")
    }
}
