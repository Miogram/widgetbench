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

import dev.mooner.neonjs.ExecutionMode
import dev.mooner.neonjs.HostAccess
import dev.mooner.neonjs.NeonContext
import dev.mooner.neonjs.NeonEngine
import dev.mooner.neonjs.NeonException
import dev.mooner.neonjs.NeonResourceLimitException
import dev.mooner.neonjs.NeonSyntaxException
import dev.mooner.neonjs.NeonTerminatedException
import dev.mooner.neonjs.NeonTimeoutException
import dev.mooner.neonjs.SandboxPolicy
import java.security.MessageDigest

/**
 * The sandbox budgets, taken from the limits Telegram documents for widgets (https://core.telegram.org/bots/widgets):
 * - one task: 500 ms of continuous JS, the first run included → [taskMs] (wall clock, per top-level evaluation);
 * - 300 ms of CPU per second → measured, not enforced, by this benchmark;
 * - memory 8 MB → NeonJS cannot cap the live heap of one context; [allocBytes] caps what one task may allocate (on
 *   Android: the heap's growth during the task). A real host enforces the 8 MB with a per-process heap watermark;
 * - 64 timers → [timers];
 * - recursion → [callDepth].
 */
data class Budgets(
    val taskMs: Long = 500,
    val statements: Long = 0,
    val callDepth: Int = 1000,
    val maxString: Int = 1 shl 20,
    val allocBytes: Long = 64L shl 20,
    val timers: Int = 64,
)

object Engines {
    fun policy(b: Budgets): SandboxPolicy = SandboxPolicy.builder()
        .maxExecutionTime(b.taskMs)
        .maxStatements(b.statements)
        .maxCallDepth(b.callDepth)
        .maxStringLength(b.maxString)
        .maxAllocatedBytes(b.allocBytes)
        .maxTimers(b.timers)
        .allowEval(false)
        .timeZone("UTC")
        .defaultLocale("en-US")
        .build()

    /** The configuration a widget host would use: interpreter only, no host access, no generated classes, no console. */
    fun widgetEngine(b: Budgets = Budgets(), intl: Boolean = false): NeonEngine = NeonEngine.builder()
        .executionMode(ExecutionMode.INTERPRETER)
        .hostAccess(HostAccess.NONE)
        .directHostCalls(false)
        .backgroundCompilation(false)
        .console(null)
        .webGlobals(true)
        .intl(intl)
        .sandbox(policy(b))
        .build()

    /** The browser/TelegramWidget stub (assets/stub/prelude.js), set by the app before the first widget. */
    @Volatile var preludeSource: String? = null

    val prelude: String by lazy {
        checkNotNull(preludeSource) { "Engines.preludeSource not set" }
    }
}

/** How an evaluation ended. */
enum class Outcome { OK, JS_ERROR, SYNTAX, BUDGET_TIME, BUDGET_RESOURCE, BUDGET_OTHER, HOST_EXCEPTION, HOST_ERROR }

class StepResult(val outcome: Outcome, val detail: String?, val ms: Double, val cpuMs: Double)

class RunResult(
    val id: String,
    val stoppedAt: String?,
    val stopOutcome: Outcome?,
    val stopDetail: String?,
    val stopOverrunMs: Double?,
    val hash: String,
    val evalErrors: List<String>,
    val errors: List<String>,
    val messages: List<String>,
    val hostFailures: List<String>,
    val snapshot: String,
    val timings: Map<String, Double>,
    val maxTaskMs: Double,
    val maxCpuPerVirtualSecondMs: Double,
    val allocatedBytes: Long,
    val maxTaskAllocBytes: Long,
    val maxStepMs: Double,
)

fun classify(t: Throwable): Pair<Outcome, String> = when (t) {
    is NeonTimeoutException -> Outcome.BUDGET_TIME to (t.message ?: "")
    is NeonResourceLimitException -> Outcome.BUDGET_RESOURCE to (t.message ?: "")
    is NeonTerminatedException -> Outcome.BUDGET_OTHER to (t.javaClass.simpleName + ": " + t.message)
    is NeonSyntaxException -> Outcome.SYNTAX to (t.message ?: "")
    is NeonException -> Outcome.JS_ERROR to (t.message ?: "")
    is Exception -> Outcome.HOST_EXCEPTION to hostTrace(t)
    else -> Outcome.HOST_ERROR to hostTrace(t)
}

fun hostTrace(t: Throwable): String {
    val top = t.stackTrace.take(6).joinToString(" < ") { "${it.className.substringAfterLast('.')}.${it.methodName}:${it.lineNumber}" }
    return "${t.javaClass.name}: ${t.message?.take(200)} @ $top"
}

/** The calling thread's CPU time and allocated bytes; the Android app swaps in android.os.Debug's (no JMX there). */
object Clocks {
    @JvmStatic var cpuNanos: () -> Long = jmxCpu()
    @JvmStatic var allocBytes: () -> Long = jmxAlloc()

    private fun jmxCpu(): () -> Long = try {
        val mx = java.lang.management.ManagementFactory.getThreadMXBean();
        { mx.currentThreadCpuTime }
    } catch (_: Throwable) { { 0L } }

    private fun jmxAlloc(): () -> Long = try {
        val mx = java.lang.management.ManagementFactory.getThreadMXBean() as com.sun.management.ThreadMXBean;
        { mx.currentThreadAllocatedBytes }
    } catch (_: Throwable) { { 0L } }
}
private fun cpuNanos(): Long = Clocks.cpuNanos()
private fun allocBytes(): Long = Clocks.allocBytes()

/**
 * Runs one widget: prelude, boot, scripts, inline handlers,
 * load, 180 frames of 16 ms (taps at frame 60, theme and chat data at frame 90), snapshot. A budget stop ends the
 * widget (Telegram stops it for good); the snapshot is still taken.
 */
class Driver(
    private val engine: NeonEngine,
    private val frames: Int = 180,
    private val frameMs: Int = 16,
) {
    fun run(id: String, html: String, perFrame: ((Int, Double) -> Unit)? = null, scriptsOverride: List<String>? = null): RunResult {
        val timings = LinkedHashMap<String, Double>()
        val evalErrors = ArrayList<String>()
        val messages = ArrayList<String>()
        val hostFailures = ArrayList<String>()
        var stoppedAt: String? = null
        var stopOutcome: Outcome? = null
        var stopDetail: String? = null
        var stopOverrun: Double? = null
        var maxTask = 0.0
        var maxStepAlloc = 0L
        var maxAnyStep = 0.0
        val alloc0 = allocBytes()
        val t0 = System.nanoTime()
        val ctx: NeonContext = engine.newContext()
        timings["newContext"] = (System.nanoTime() - t0) / 1e6
        try {
            fun step(name: String, always: Boolean = false, block: () -> Any?): Any? {
                if (stoppedAt != null && !always) return null
                val s = System.nanoTime(); val c = cpuNanos(); val a = allocBytes()
                try {
                    val r = block()
                    val ms = (System.nanoTime() - s) / 1e6
                    maxStepAlloc = maxOf(maxStepAlloc, allocBytes() - a)
                    if (name == "tick") maxTask = maxOf(maxTask, ms)
                    if (name != "prelude") maxAnyStep = maxOf(maxAnyStep, ms)
                    lastStep = StepResult(Outcome.OK, null, ms, (cpuNanos() - c) / 1e6)
                    return r
                } catch (t: Throwable) {
                    val ms = (System.nanoTime() - s) / 1e6
                    if (name != "prelude") maxAnyStep = maxOf(maxAnyStep, ms)
                    val (o, d) = classify(t)
                    lastStep = StepResult(o, d, ms, (cpuNanos() - c) / 1e6)
                    when (o) {
                        Outcome.JS_ERROR, Outcome.SYNTAX -> {
                            evalErrors.add("$name: " + jsErrorName(t as NeonException, o))
                            messages.add(t.message ?: "")
                        }
                        Outcome.BUDGET_TIME, Outcome.BUDGET_RESOURCE, Outcome.BUDGET_OTHER -> {
                            stoppedAt = name; stopOutcome = o; stopDetail = d
                            if (o == Outcome.BUDGET_TIME) stopOverrun = ms - engine.sandbox.maxExecutionMillis
                        }
                        Outcome.HOST_EXCEPTION, Outcome.HOST_ERROR -> {
                            hostFailures.add("$name: $d")
                            stoppedAt = name; stopOutcome = o; stopDetail = d
                        }
                        Outcome.OK -> {}
                    }
                    return null
                }
            }
            val tp = System.nanoTime()
            step("prelude") { ctx.eval(Engines.prelude, "prelude.js") }
            timings["prelude"] = (System.nanoTime() - tp) / 1e6
            ctx["__html"] = html
            val tb = System.nanoTime()
            step("boot") { ctx.eval("__boot(__html)", "boot") }
            timings["boot"] = (System.nanoTime() - tb) / 1e6
            val scriptsJson = step("scripts") { ctx.eval("__scripts()", "scripts").asString() } as String? ?: "[]"
            val scripts = scriptsOverride ?: Json.parseStringArray(scriptsJson)
            val ts = System.nanoTime()
            scripts.forEachIndexed { i, s -> step("script$i") { ctx.eval(s, "script$i") } }
            timings["scripts"] = (System.nanoTime() - ts) / 1e6
            val inline = Json.parseStringArray(step("inline") { ctx.eval("__inlineHandlers()", "inline").asString() } as String? ?: "[]")
            inline.forEachIndexed { i, code -> step("inline$i") { ctx.eval("__bindInline($i, function(event){$code\n})", "inline$i") } }
            val tl = System.nanoTime()
            step("load") { ctx.eval("__fireLoad()", "load") }
            step("tick") { ctx.eval("__tick($frameMs)", "tick") }
            timings["load+firstFrame"] = (System.nanoTime() - tl) / 1e6
            timings["coldStart"] = (System.nanoTime() - t0) / 1e6
            // CPU per virtual second (62.5 frames)
            var maxPerSecond = 0.0
            var windowCpu = lastStep?.cpuMs ?: 0.0
            var windowStart = 0
            for (f in 2..frames) {
                step("tick") { ctx.eval("__tick($frameMs)", "tick") }
                val cpu = lastStep?.cpuMs ?: 0.0
                perFrame?.invoke(f, cpu)
                windowCpu += cpu
                if ((f - windowStart) * frameMs >= 1000) { maxPerSecond = maxOf(maxPerSecond, windowCpu); windowCpu = 0.0; windowStart = f }
                if (f == 60) step("interact") { ctx.eval("__interact()", "interact") }
                if (f == 90) {
                    step("tg") { ctx.eval("__fireTg('themeChanged')", "tg") }
                    step("tg") { ctx.eval("__fireTg('chatDataChanged', '{\"v\":1}')", "tg") }
                }
            }
            maxPerSecond = maxOf(maxPerSecond, windowCpu)
            timings["total"] = (System.nanoTime() - t0) / 1e6
            val snap = step("snapshot", always = true) { ctx.eval("__snapshot()", "snapshot").asString() } as String? ?: "{}"
            val msgs = step("messages", always = true) { ctx.eval("__messages()", "messages").asString() } as String? ?: "[]"
            messages.addAll(Json.parseStringArray(msgs))
            val snapObj = Json.parse(snap)
            @Suppress("UNCHECKED_CAST")
            val errs = ((snapObj as? Map<String, Any?>)?.get("errors") as? List<Any?>)?.map { it.toString() } ?: emptyList()
            return RunResult(id, stoppedAt, stopOutcome, stopDetail, stopOverrun, sha16(snap), evalErrors, errs, messages,
                hostFailures, snap, timings, maxTask, maxPerSecond, allocBytes() - alloc0, maxStepAlloc, maxAnyStep)
        } finally {
            ctx.close()
        }
    }

    private var lastStep: StepResult? = null

    private fun jsErrorName(t: NeonException, o: Outcome): String {
        if (o == Outcome.SYNTAX) return "SyntaxError"
        val n = try { t.guestValue?.getMember("name")?.asString() } catch (_: Throwable) { null }
        return n ?: t.message?.substringBefore(':')?.trim() ?: "Error"
    }
}

fun sha16(s: String): String = MessageDigest.getInstance("SHA-256").digest(s.toByteArray()).joinToString("") { "%02x".format(it) }.take(16)
