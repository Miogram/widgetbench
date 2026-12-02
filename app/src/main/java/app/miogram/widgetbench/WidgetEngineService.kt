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

import android.app.Service
import android.content.Intent
import android.os.Binder
import android.os.IBinder
import android.os.Parcel
import android.os.Process
import android.os.SystemClock
import dev.mooner.neonjs.NeonContext

/**
 * The engine host in an android:isolatedProcess (":sandbox"): no permissions, its own uid, killed with its process. Plain
 * Binder transactions (no AIDL), so that the measured round trip is the platform's own cost.
 */
class WidgetEngineService : Service() {
    companion object {
        const val PING = IBinder.FIRST_CALL_TRANSACTION
        const val INFO = PING + 1
        const val RUN_HTML = PING + 2
        const val RUN_JS = PING + 3
        const val OPEN = PING + 4
        const val TICK = PING + 5
        const val CLOSE = PING + 6
        const val RUN_ASSET = PING + 7
        const val MEM = PING + 8
        val created = SystemClock.elapsedRealtimeNanos()
    }

    private val onCreateAt = SystemClock.elapsedRealtimeNanos()
    private var engineInitMs = -1.0
    private val engine by lazy {
        val t = System.nanoTime()
        Engines.widgetEngine(Budgets()).also { engineInitMs = (System.nanoTime() - t) / 1e6 }
    }
    private var live: NeonContext? = null

    init {
        Clocks.cpuNanos = { android.os.Debug.threadCpuTimeNanos() }
        Clocks.allocBytes = { 0L }
    }

    /** Runs [block] on a fresh thread with a phone-sized stack (the engine thread), waiting at most [timeoutMs]. */
    private fun <T> onEngineThread(stackKB: Long = 1024, timeoutMs: Long = 30_000, block: () -> T): T? {
        var out: T? = null
        var err: Throwable? = null
        val th = Thread(null, { try { out = block() } catch (t: Throwable) { err = t } }, "wb-engine", stackKB * 1024)
        th.start(); th.join(timeoutMs)
        if (th.isAlive) throw IllegalStateException("engine thread still running after $timeoutMs ms")
        err?.let { throw it }
        return out
    }

    private val binder = object : Binder() {
        override fun onTransact(code: Int, data: Parcel, reply: Parcel?, flags: Int): Boolean {
            when (code) {
                PING -> reply?.writeLong(SystemClock.elapsedRealtimeNanos())
                INFO -> reply?.writeString(Json.write(mapOf(
                    "pid" to Process.myPid(), "uid" to Process.myUid(), "isolated" to Process.isIsolated(),
                    "processStartElapsedMs" to Process.getStartElapsedRealtime(), "classInitElapsedMs" to created / 1_000_000,
                    "onCreateElapsedMs" to onCreateAt / 1_000_000, "maxHeapMB" to Runtime.getRuntime().maxMemory() / 1048576)))
                MEM -> {
                    val mi = android.os.Debug.MemoryInfo().also { android.os.Debug.getMemoryInfo(it) }
                    reply?.writeString(Json.write(mapOf("pssKB" to mi.totalPss, "javaHeapKB" to mi.getMemoryStat("summary.java-heap"),
                        "nativeHeapKB" to mi.getMemoryStat("summary.native-heap"), "codeKB" to mi.getMemoryStat("summary.code"))))
                }
                RUN_HTML, RUN_JS, RUN_ASSET -> {
                    val id = data.readString()!!
                    // RUN_ASSET: the case is read from the APK here (the isolated process can read its own APK), as a
                    // multi-megabyte script does not fit a Binder transaction
                    val text = if (code == RUN_ASSET) assets.open(id).readBytes().toString(Charsets.UTF_8) else data.readString()!!
                    val frames = data.readInt()
                    val json = try {
                        onEngineThread {
                            val firstEngine = engineInitMs < 0
                            val e = engine
                            val r = if (code != RUN_HTML) Driver(e, frames).run(id, "<body></body>", scriptsOverride = listOf(text)) else Driver(e, frames).run(id, text)
                            @Suppress("UNCHECKED_CAST")
                            val logs = ((Json.parse(r.snapshot) as? Map<String, Any?>)?.get("logs") as? List<Any?>)?.map { it.toString() } ?: emptyList()
                            Json.write(mapOf("id" to id, "engineInitMs" to if (firstEngine) engineInitMs else null, "timings" to r.timings,
                                "stop" to r.stopOutcome?.name, "stopAt" to r.stoppedAt, "stopDetail" to r.stopDetail?.take(200), "maxStepMs" to r.maxStepMs,
                                "evalErrors" to r.evalErrors.take(5), "errors" to r.errors.take(5), "messages" to r.messages.take(3).map { it.take(120) },
                                "host" to r.hostFailures, "escapes" to logs.filter { it.contains("ESCAPE") }, "hash" to r.hash,
                                "heapUsedMB" to (Runtime.getRuntime().totalMemory() - Runtime.getRuntime().freeMemory()) / 1048576.0))
                        }
                    } catch (t: Throwable) {
                        Json.write(mapOf("id" to id, "host" to listOf(classify(t).second)))
                    }
                    reply?.writeString(json)
                }
                OPEN -> {
                    val html = data.readString()!!
                    val ms = onEngineThread {
                        val t = System.nanoTime()
                        live?.close()
                        val c = engine.newContext()
                        c.eval(Engines.prelude, "prelude.js")
                        c["__html"] = html
                        c.eval("__boot(__html)")
                        for (s in Json.parseStringArray(c.eval("__scripts()").asString())) try { c.eval(s) } catch (_: Throwable) {}
                        c.eval("__fireLoad()")
                        live = c
                        (System.nanoTime() - t) / 1e6
                    }
                    reply?.writeDouble(ms ?: -1.0)
                }
                TICK -> {
                    // runs on the binder thread: the per-frame cost as the app would see it (no extra thread hop)
                    val c0 = android.os.Debug.threadCpuTimeNanos(); val t0 = System.nanoTime()
                    try { live?.eval("__tick(16)") } catch (_: Throwable) {}
                    reply?.writeLong(System.nanoTime() - t0)
                    reply?.writeLong(android.os.Debug.threadCpuTimeNanos() - c0)
                }
                CLOSE -> { live?.close(); live = null }
                else -> return super.onTransact(code, data, reply, flags)
            }
            return true
        }
    }

    override fun onCreate() {
        super.onCreate()
        Engines.preludeSource = assets.open("stub/prelude.js").readBytes().toString(Charsets.UTF_8)
    }

    override fun onBind(intent: Intent): IBinder = binder
}
