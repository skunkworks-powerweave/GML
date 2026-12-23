# The phone app (`apps/mobile`)

Expo SDK 58, Android first. The app talks only to `/api/app/v1`; it holds no
server key and no address of a real server.

**Nothing here has been run on a phone or an emulator yet.** What has and has not
been checked is at the end.

## Layout

| Folder | What | Runs in Node tests |
|---|---|---|
| `src/core` | database, offline period, sync engine, downloads, accounts | yes |
| `src/native` | SQLite, secure store, files, network, background task | no |
| `src/ui`, `src/app` | screens | no |

Tests are in `tests/behaviour/`:

- `app-phone-core.test.ts`, `app-mobile-source.test.ts`: no database.
- `app-engine.test.ts`: the app's real engine against the real routes over a bad
  network. Needs a test database. `SYNC_ROUNDS` sets how many rounds.
- `app-offline-copy.test.ts`: the worker's MP4 and the download route. Needs a
  test database and ffmpeg.

## Run it against this computer

A development build accepts only `http://localhost`, `http://127.0.0.1` or
`http://10.0.2.2` (the emulator's name for the computer). A release build accepts
only `https`.

1. Start your own test server with `APP_API=on` in its environment. Without it
   every route of the app answers 404 `not_found`.
2. Phone on a cable, with USB debugging:

       adb reverse tcp:3000 tcp:3000
       adb reverse tcp:54321 tcp:54321

   The second line is for video downloads: the signed link points to Storage, at
   the address the server has for it (`NEXT_PUBLIC_SUPABASE_URL`). Use its port.
3. `EXPO_PUBLIC_API_URL` is read when the JavaScript is bundled
   (default `http://localhost:3000`).

## Build on this computer

No Expo account, no cloud build, nothing uploaded. Turn Expo's telemetry off.
Keep the Android SDK and the Gradle home in folders of their own.

    export EXPO_NO_TELEMETRY=1
    export ANDROID_HOME=<sdk folder> GRADLE_USER_HOME=<folder> ANDROID_USER_HOME=<folder>
    cd apps/mobile
    pnpm exec expo prebuild --platform android --no-install
    cd android
    ./gradlew assembleDebug --max-workers=1 -Dorg.gradle.jvmargs=-Xmx2g

`android/` is made by `prebuild` and is not committed. The package name in
`app.json` (`org.example.gmllearning`) is a placeholder: the real one is chosen
with the first release and cannot be changed later.

## What the phone keeps

- One database and one video folder for each account. The database is encrypted
  (SQLCipher); its key is in the secure store. The app refuses to open it if
  SQLCipher is not in the build.
- Android backups are off for the whole app. **iOS backup exclusion is not
  done.**
- A change and its place in the send queue are written in one transaction.
  Upgrades of the database never drop or empty the tables that hold work.
- Sign-out removes the account's data when everything has been received;
  otherwise the person chooses to keep it or delete it.
- A video is kept only when its rights record allows it. It is checked against
  the server's size and checksum before it counts as downloaded.

## Video copies

The worker makes one 360p MP4 for each video that is approved and may be kept
offline (job `offline_copy`, queue `transcode`), stores it in `videos-original`
under `offline/<media id>/<sha256>.mp4` and names it on the media record. The
source's metadata is not copied. A copy that fails for good is tried again when
the media record changes.

## Not checked on a device

Everything that needs one: the app starting, the Keystore, encryption on disk,
backup exclusion, background sync, airplane mode, an interrupted or resumed
download, low storage, video playback and captions, TalkBack and touch target
sizes, cleartext HTTP to this computer, the Android build itself, and iOS.
