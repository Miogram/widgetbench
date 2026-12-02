# Third-party software in widgetbench

The widgetbench APK contains the following third-party software. widgetbench itself is licensed under the GNU General
Public License, version 3 or later (see `LICENSE`); these components keep their own licences.

## NeonJS

- Project: https://github.com/mooner1022/neon-js (built from the fork https://github.com/Miogram/neon-js, unmodified,
  at commit d47b8bfc92b4ca3309a2b2d535916b9edf1e0591)
- Copyright 2026 mooner1022
- Licence: Apache License 2.0 (the full text follows in the app's licence screen and is in
  `third_party/neon-js/LICENSE`). Its NOTICE, which includes the Unicode License V3 for the Unicode data it carries,
  follows below in the app and is in `third_party/neon-js/NOTICE`.
- Modules used: `neonjs-core` and `neon-vm`, in interpreter mode only.

## Kotlin standard library

- Project: https://github.com/JetBrains/kotlin
- Copyright 2010-2026 JetBrains s.r.o. and Kotlin Programming Language contributors
- Licence: Apache License 2.0

## ASM

- Project: https://asm.ow2.io (a dependency of NeonJS; mostly removed by R8 because interpreter mode does not use it)
- Copyright (c) 2000-2011 INRIA, France Telecom. All rights reserved.
- Licence: BSD 3-Clause:

  Redistribution and use in source and binary forms, with or without modification, are permitted provided that the
  following conditions are met: 1. Redistributions of source code must retain the above copyright notice, this list of
  conditions and the following disclaimer. 2. Redistributions in binary form must reproduce the above copyright notice,
  this list of conditions and the following disclaimer in the documentation and/or other materials provided with the
  distribution. 3. Neither the name of the copyright holders nor the names of its contributors may be used to endorse or
  promote products derived from this software without specific prior written permission.

  THIS SOFTWARE IS PROVIDED BY THE COPYRIGHT HOLDERS AND CONTRIBUTORS "AS IS" AND ANY EXPRESS OR IMPLIED WARRANTIES,
  INCLUDING, BUT NOT LIMITED TO, THE IMPLIED WARRANTIES OF MERCHANTABILITY AND FITNESS FOR A PARTICULAR PURPOSE ARE
  DISCLAIMED. IN NO EVENT SHALL THE COPYRIGHT OWNER OR CONTRIBUTORS BE LIABLE FOR ANY DIRECT, INDIRECT, INCIDENTAL,
  SPECIAL, EXEMPLARY, OR CONSEQUENTIAL DAMAGES (INCLUDING, BUT NOT LIMITED TO, PROCUREMENT OF SUBSTITUTE GOODS OR
  SERVICES; LOSS OF USE, DATA, OR PROFITS; OR BUSINESS INTERRUPTION) HOWEVER CAUSED AND ON ANY THEORY OF LIABILITY,
  WHETHER IN CONTRACT, STRICT LIABILITY, OR TORT (INCLUDING NEGLIGENCE OR OTHERWISE) ARISING IN ANY WAY OUT OF THE USE
  OF THIS SOFTWARE, EVEN IF ADVISED OF THE POSSIBILITY OF SUCH DAMAGE.

## Not included: Telegram's widget corpus

The published results ran 30 widgets from Telegram's widget-sandbox corpus. That repository has no licence, so its
files are not in this repository or in release builds made from it as is. `scripts/fetch-corpus.sh` downloads them
from their public source for a local build.
