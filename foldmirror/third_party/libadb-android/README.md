# libadb-android 3.1.1（取り込み）

- 出典: https://github.com/MuntashirAkon/libadb-android （tag 3.1.1）
- ライセンス: BSD-3-Clause AND (GPL-3.0-or-later OR Apache-2.0)。本プロジェクトは Apache-2.0 を選択。原文は `COPYING` と `LICENSES/`
- 取り込み先: `app/src/main/java/io/github/muntashirakon/adb/`
- 変更点: `AdbConnection.open()` で、応答が早いと通知を取りこぼして固まる競合を修正
