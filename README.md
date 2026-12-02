# widgetbench

widgetbench is an Android app that measures how fast and how safely the [NeonJS](https://github.com/mooner1022/neon-js) JavaScript engine can run Telegram-style bot widgets on a phone.

Telegram bot widgets are small HTML + JavaScript cards inside a chat. A chat app that wants to show them has to run untrusted JavaScript from bots without risking the app. widgetbench tries the approach we plan to use:
- an interpreter written in pure Kotlin, with no native code and no WebView;
- running in a separate, permission-less Android process (`android:isolatedProcess`);
- killed and replaced when a widget misbehaves.

The app answers practical questions:
- How long does a widget take to appear?
- How much memory does each one cost?
- How much CPU does an animated one burn?
- How quickly can a stuck widget be stopped?

## What it measures

One tap on **Run** goes through six steps. It takes about 30 s on a fast phone and a few minutes on a slow one.

1. **First widget in a fresh process.** It starts the engine, creates a page, loads the browser stub, runs the widget's script and draws the first frame. Only the first run after the app starts measures this.
2. **Cold start per widget.** Every bundled widget is started three times from a fresh page, in an already warm process. You get the median, the 90th percentile and the slowest. Any widget that hit its time budget is listed.
3. **Memory per live widget.** It starts 20 widgets, keeps them alive, and reports the extra Java heap and memory (PSS) per widget.
4. **Animation CPU.** It runs two animated sample widgets at 60 frames per second for 10 seconds each, and reports the share of one CPU core they used. Telegram allows a widget 300 ms of CPU per second, which is 30 % of a core.
5. **Sandbox process.** Five times, it starts a new isolated process, opens a widget in it and measures its memory. Then it measures a plain Binder call into that process, and one animation frame done over Binder.
6. **Watchdog.** It runs five hostile scripts in the sandbox, from `app/src/main/assets/attacks`:
   - an endless loop;
   - a catastrophic regular expression;
   - three cases that NeonJS cannot interrupt from inside the engine.

   Each gets the 500 ms budget plus 500 ms slack. The engine stops what it can by itself. For the rest, the app kills the sandbox process, measures how long the kill and the replacement take, and checks that the new process works.

The engine is configured as a widget host would use it:
- interpreter only;
- no access to Java objects;
- `eval` off;
- 500 ms per task, 64 MB of allocation per task, recursion depth 1000.

## How to run it

1. Install the APK. Build it (below), or download one from the [releases](../../releases). Release APKs contain only the built-in sample widgets (see "Building"), so their numbers are not comparable with the table.
2. Open **widgetbench**, keep the screen on, close other apps, and tap **Run**.
3. When it says "Done", tap **Share** to send the plain-text report.

The report starts with the phone model, SoC, Android version and RAM. **Licences** shows the licence texts.

A freshly installed app has not yet been optimised by Android. Numbers from a second run a day later are usually a little better.

From a computer: `adb shell am start -n app.miogram.widgetbench/.BenchActivity --ez autorun true`. Each report line is also written to logcat with the tag `WIDGETBENCH`, and the run ends with `DONE`.

## How to read the report

- **First widget … ready in N ms**: what a user waits for the first widget after the app (or the widget process) starts cold. The line breaks it down into engine setup, page, stub and script. "Stub prelude" is the browser stand-in written in JavaScript; a real host would precompile it once per process.
- **Per-widget cold start**: the typical cost of showing one more widget. Under 50 ms feels instant; the slowest widgets are heavy 3-D or chart demos.
- **Memory per live widget**: about 1 MB means 20 visible widgets cost about 20 MB.
- **Animation CPU, % of a core**: lower is better. More than 30 % would hit Telegram's throttle.
- **Isolated process**:
  - "start + bind" is the cost of a new sandbox process, and "first widget in the new process" is that process's cold start. Both are why a real host keeps one sandbox process warm.
  - "one animation frame over IPC" is what it costs to drive a frame across processes synchronously. A real host should share a frame buffer instead.
- **Watchdog**: for each hostile script, either "stopped by the engine" (with how long the script itself ran, which should be about 500 ms) or "killed in N ms, new process bound in M ms". The app process must always survive.

## Results

These eight phones ran widgetbench with NeonJS at commit `d47b8bf`, with the 30 Telegram corpus widgets fetched (see below). The Pixel 3a ran an earlier build. That build did not report the script's own run time at a budget stop, so its 690-776 ms stop time includes the page setup before the script; the other phones show the engine stopping at 500.3-502.7 ms of script time.

**Speed:**

| Phone | SoC | Android | First widget, fresh process | Cold start per widget, median / p90 / slowest | Animated widget, % of a core | Memory per widget |
|---|---|---|---|---|---|---|
| Google Pixel 10 Pro | Tensor G5 | 17 | 75 ms | 10.6 / 25.3 / 151.5 ms | 11.5 / 16.8 | 1.05 MB |
| vivo V2405A | MediaTek Dimensity 9500 (MT6991) | 17 | 68 ms | 13.0 / 28.2 / 171 ms | 6.1 / 12.7 | 1.1 MB |
| vivo V2425A | Snapdragon 8 Gen 3 (SM8650) | 17 | 80 ms | 14.2 / 34.7 / 188 ms | 7.3 / 14.9 | 1.1 MB |
| Google Pixel 7 | Tensor G2 (GS201) | 17 beta | 158 ms | 22 / 51 / 277 ms | 13.3 / 20.4 | 1.1 MB |
| OnePlus 10T | Snapdragon 8+ Gen 1 (SM8450) | 16 | 121 ms | 26.7 / 62 / 306.5 ms | 8.5 / 20.4 | 1.1 MB |
| POCO (Xiaomi 25053PC47G) | Snapdragon SM8735 | 16 | 153 ms | 37.7 / 87.4 / 388 ms | 6.6 / 16.5 | 1.1 MB |
| realme RMX3871 | Snapdragon 685 (SM6225) | 15 | 614 ms | 70.7 / 194 / 617.5 ms¹ | 13.4 / 14.8 | 1.1 MB |
| Google Pixel 3a | Snapdragon 670 (SDM670) | 12 | 365 ms | 96.5 / 202.5 / 636.5 ms | 13.7 / 21.6 | 1.1 MB |

¹ One heavy 3-D widget hit its 500 ms budget on this phone.

**Sandbox process and watchdog:**

| Phone | New process: start + bind | New process: first widget | Process memory (PSS) | Binder call | One frame over IPC, median / p95 | Engine stop (500 ms budget) | Watchdog: killed in / replaced in |
|---|---|---|---|---|---|---|---|
| Google Pixel 10 Pro | 120-242 ms | 188-290 ms | 13.8-17.9 MB | 54 µs | 1.65 / 2.65 ms | 500.4-502.7 ms | 54-120 / 52-93 ms |
| vivo V2405A | 61-80 ms | 84-91 ms | 15.3 MB | 75 µs | 0.91 / 2.15 ms | 500.4-501.3 ms | 34-59 / 73-92 ms |
| vivo V2425A | 50-93 ms | 87-114 ms | 17-22 MB | 61 µs | 0.37 / 0.61 ms | 500.3-500.4 ms | 37-56 / 63-73 ms |
| Google Pixel 7 | 95-124 ms | 137-185 ms | 14.3 MB | 69 µs | 0.53 / 2.67 ms | 500.6 ms | 139-238 / 154-183 ms |
| OnePlus 10T | 91-154 ms | 103-201 ms | 14 MB | 60 µs | 0.46 / 0.77 ms | 500.3-500.4 ms | 23-57 / 127-179 ms |
| POCO (Xiaomi 25053PC47G) | 104-146 ms | 92-244 ms | 15-20 MB | 147 µs | 1.0 / 1.8 ms | 500.3 ms | 28-48 / 134-216 ms |
| realme RMX3871 | 143-217 ms | 243-253 ms | 13.4 MB | 75 µs | 0.97 / 1.78 ms | 500.5 ms | 107-124 / 185-197 ms |
| Google Pixel 3a | 80-135 ms | 327-404 ms | 18-22 MB | 55 µs | 3.6 / 6.2 ms | 690-776 ms² | 45-82 / 99-131 ms |

² Includes page setup; see above.

**In short:**
- A widget costs about 1 MB.
- It appears in 10-100 ms on a warm process.
- It is stopped on time.
- A misbehaving sandbox process is replaced in well under half a second, and the app itself was never affected.

A new sandbox process plus its first widget costs 150-650 ms, so a host should keep one warm, start it early, and preload the engine.

## Building

You need:
- the Android SDK (`ANDROID_HOME` set, or `sdk.dir` in `local.properties`);
- a **JDK 25**. NeonJS's build asks for a Java 25 toolchain. The simplest way is to run Gradle on a JDK 25 (`JAVA_HOME` pointing to it); a JDK 25 installed where Gradle looks for toolchains also works.

```sh
git clone --recursive https://github.com/Miogram/widgetbench.git
cd widgetbench
./scripts/fetch-corpus.sh          # optional: the 30 Telegram widgets behind the published numbers
./gradlew :app:assembleRelease     # app/build/outputs/apk/release/app-release.apk
```

**Where NeonJS comes from:** it is built from source. `third_party/neon-js` is a git submodule of [Miogram/neon-js](https://github.com/Miogram/neon-js), a fork of NeonJS, pinned to the measured commit. To use an upstream release from NeonJS's Maven repository instead, run `./gradlew -Pneonjs=maven :app:assembleRelease`. Note that 0.1.9 is older than the measured commit.

**The release build:**
- is optimised by R8, which is what we want to measure;
- is signed with your machine's debug key, so anyone can build and install it;
- is not debuggable, but it is profileable.

**Telegram's widget corpus:** the corpus widgets come from [TelegramMessenger/widget-sandbox](https://github.com/TelegramMessenger/widget-sandbox). That repository has no licence, so they are not part of this repository. `scripts/fetch-corpus.sh` downloads the 30 used here from their public source, pinned to v0.6.5. Without them, the app runs on its eight built-in sample widgets (`app/src/main/assets/samples`); it works, but its numbers are not comparable with the table above.

## Licence

widgetbench is free software under the GNU General Public License, version 3 or later; see [LICENSE](LICENSE). It includes the following under their own licences, listed in [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md) and shown in the app:
- NeonJS (Apache License 2.0, with its NOTICE);
- the Kotlin standard library (Apache License 2.0);
- parts of ASM (BSD 3-Clause).
