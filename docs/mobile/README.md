# The phone app (`apps/mobile`)

Expo SDK 58, Android first. The app talks only to `/api/app/v1`; it holds no
server key and no address of a real server.

**It has run in a virtual Android phone, never on a real one.** What has and has
not been checked is at the end.

## Layout

| Folder | What | Runs in Node tests |
|---|---|---|
| `src/core` | database, offline period, sync engine, downloads, accounts, what each block shows | yes |
| `index.js` | The start: the background task first, then the router, which loads our files only for a screen | no |
| `src/native` | SQLite, secure store, files, network, background task | no |
| `src/ui`, `src/app` | screens | no |

Tests are in `tests/behaviour/`:

- `app-phone-core.test.ts`, `app-mobile-source.test.ts`: no database.
- `app-phone-blocks.test.ts`: no database. It also fills in and submits every
  workbook definition in `ASC_CONTENT_DIR` (by default `content/workbook` beside
  the repository), and is skipped where there is none.
- `app-engine.test.ts`: the app's real engine against the real routes over a bad
  network. Needs a test database. `SYNC_ROUNDS` sets how many rounds.
- `app-files.test.ts`, `app-evidence.test.ts`: photos and PDFs, the routes and
  then the phone against them, unsent work, and a random run of two phones and
  the website. Need a test database. `EVIDENCE_ROUNDS` sets how many rounds
  (300 by default).
- `app-conflicts.test.ts`: the conflict cases, two phones against the real
  routes. Needs a test database.
- `app-rtt-phone.test.ts`: what the phone keeps of RTT and when it goes. The
  last test needs a test database; the others do not.
- `app-api-ascend.test.ts`, `app-ascend-phone.test.ts`: the ASCEND screens,
  their routes and what the phone keeps of them. Need a test database.
- `app-offline-copy.test.ts`: the worker's MP4 and its removal of unused ones,
  the download and play routes, and kept pictures. Needs a test database and
  ffmpeg.

## Run it against this computer

A development build accepts only `http://localhost`, `http://127.0.0.1` or
`http://10.0.2.2` (the emulator's name for the computer). A release build accepts
only `https`.

1. Start your own test server with `APP_API=on` in its environment. Without it
   every route of the app answers 404 `not_found`.
2. Phone on a cable, with USB debugging:

       adb reverse tcp:3000 tcp:3000
       adb reverse tcp:54321 tcp:54321

   The second line is for video downloads and for videos played from the
   internet: the signed links point to Storage, at the address the server has for
   it (`NEXT_PUBLIC_SUPABASE_URL`). Use its port.
3. `EXPO_PUBLIC_API_URL` is read when the JavaScript is bundled
   (default `http://localhost:3000`).

## Build on this computer

No Expo account, no cloud build, nothing uploaded. Turn Expo's telemetry off.
Keep the Android SDK and the Gradle home in folders of their own.

**On Windows, build from a copy in a short folder, with a flat `node_modules`.**
Windows allows 260 characters in a path, and with pnpm's usual layout the native
part of the build goes past it. Copy `package.json`, `pnpm-lock.yaml`,
`pnpm-workspace.yaml`, `apps` and `packages` there, and in that folder run

    pnpm install --frozen-lockfile --config.node-linker=hoisted --filter "@gml/mobile..."

Then, from the copy (elsewhere: from the repository):

    export EXPO_NO_TELEMETRY=1
    export ANDROID_HOME=<sdk folder> GRADLE_USER_HOME=<folder> ANDROID_USER_HOME=<folder>
    cd apps/mobile
    pnpm exec expo prebuild --platform android --no-install
    cd android
    ./gradlew assembleDebug --max-workers=1 -Dorg.gradle.jvmargs=-Xmx2g

`android/` is made by `prebuild` and is not committed. The package name in
`app.json` (`org.example.gmllearning`) is a placeholder: the real one is chosen
with the first release and cannot be changed later.

`app.json` takes out three permissions that the template and `expo-file-system`
add: reading and writing the phone's shared storage (the system's picker needs
neither) and drawing over other apps. What
the development client adds (a Bonjour service and the "local network" text on
iOS) is taken out of every other build by `expo-dev-launcher` itself; look at the
finished `Info.plist` and manifest all the same before the first release.

An iPhone build needs a Mac with Xcode or a cloud build, and an Apple account.
Neither exists. All that is written here about iOS was read in the packages'
source and in Apple's pages, never seen.

## RTT

A person in ASCEND and RTT chooses the programme at the top of *My learning*.
Subjects, modules, lessons and readings are read only. The list, and each subject
and lesson that was opened, stay on the phone for reading without internet, within
the offline period; a lesson is fetched again only when it changed. A subject that
is not hers any more leaves at the next contact. Lesson text is shown as plain
text, as on the website. The same switch as the rest: `APP_API`.

A reading's PDF is read inside the app, with her name and the date over it; there
is no share, "open in" or print. A lesson's video plays in the app, from the
internet or from the downloaded copy, and goes on where she stopped (the furthest
place counts, on the website too). Captions and the transcript are shown where the
rights record has them and is approved.

What of RTT may be kept is what its rights record says (`learning_media`), and
nothing else: an administrator adds the reading's PDF or the lesson's video on
*Admin, Programmes, ASCEND workbook, Media*, approves it and switches keeping on.
Without a record nothing is kept. A PDF that may not be kept is in the app's cache
only while its screen is open; the cache is emptied then and at the next start.
Withdrawn rights stop the app from showing the item at all; the website's RTT
pages do not read the record and go on showing it.

| Route | Answer |
|---|---|
| `GET /api/app/v1/rtt/media` | What she may keep, of the subjects she is shown. Asked at each contact; what has left the list leaves the phone |
| `GET /api/app/v1/rtt/readings/{id}/file` | The PDF; with `?keep=1` only where it may be kept |
| `GET /api/app/v1/rtt/lessons/{id}/play` | A signed playlist, her place, captions |
| `GET /api/app/v1/rtt/lessons/{id}/download` | A link to the 360p copy (an hour), its size and checksum |

GML records each opening that the server answers, and the download of a copy.
Opening a copy that is already on the phone is not recorded.

On Android the viewer draws pictures of the pages. On iOS, read in its source
only, it is Apple's PDF view, where text can be selected, copied and shared.
Settle that before the first iPhone build.

The PDF viewer is `react-native-pdf-renderer`: it has native code, so a build
made before it was added has to be made again. It draws pages as pictures, which
a screen reader cannot read.

## Interactive modules (SCORM)

With internet only. *Open lesson* on the subject screen asks the server for a
ticket (`POST /api/app/v1/scorm/{id}/ticket`: it works once, for 60 seconds)
and opens it in the browser window inside the app; a phone that has none uses
its own browser, and the screen says so. `GET /api/scorm/open` trades the
ticket for a cookie that opens that one module and nothing else of the website,
for at most 4 hours and only while the phone stays signed in. The window shows
the website's player and her name, and sends the results to the server itself;
nothing of the module is kept on the phone. A page still open from another
person on a shared phone can store nothing: each page names the person it was
made for, and the server compares that with the cookie. The switch is `APP_API`, as for the rest: with it
off no ticket is given, none opens and no window is served. The ticket is in the
address: the edge server removes it from its logs (`docker/Caddyfile`), and any
other proxy in front of the server has to do the same.

## Quizzes that count

RTT quizzes open from their subject, ASCEND assessments from *My learning*. Both
need internet to start and to send (`POST /api/app/v1/quizzes/{slug}/start` and
`/submit`); GML keeps the time and the number of attempts, and marks. The phone
keeps only what she picked, in her encrypted database, until GML has answered:
never which answers are right. Without a network she can go on choosing, and is
told that her time is still running. When the time is up, what she chose is sent
by itself, once, if the screen is open and there is a network. Answers that did
not reach GML are listed with her unsent work, and signing out asks about them.
The countdown is a help, not the rule: a phone that sleeps for less than 30
seconds at a time can show more time than GML allows (`core/quiz.ts`). Where the
phone's own clock says that the time is up (it slept, or somebody set the clock),
GML is asked for the true time before anything is sent. A quiz open on two
screens has one set of picks. If the attempt was ended elsewhere, *Go on* begins
a new one and says that the earlier picks are gone.
A phone clock set far ahead has one effect that is left: timed picks count as too
late, and signing out then does not ask about them.

## ASCEND screens in *Me*

| Screen | On the phone |
|---|---|
| Sessions, My record | The last copy, from `GET bootstrap`; read only |
| My notes | Her private notes as they stand on this phone, also without a network; changed in the activity |
| Notifications | The last copy, what the website's inbox lists; marking read needs internet |
| Consent form, baseline and endline | Online only; nothing of them is stored |
| Reviews (reviewers), Workbook progress (administrators) | Online only; nothing is stored |

A consent form already sent, and names and exports of progress, are on the
website; the screens say so.

## Notifications

The worker writes the reminders into `notifications` (session tomorrow, activity
opened, work due in two days) and queues one job on the `push` queue for each
unread row and signed-in phone, never between 21:00 and 07:00 Indian time. The
phone is given a general sentence and the row's id only. **No real sender
exists:** `logOnly` in `apps/worker/src/push.ts` writes "would send" to the log
and makes no network call. A real one (Expo's push service in front of Google
and Apple) needs GML's approval and a Firebase project, and the build needs an
Expo project id so that the app can ask for a token.

On the phone nothing happens before she switches notifications on in *Me*
(`src/core/notify.ts`). Then the phone reminds her by itself, three days after
work began to wait and every three days after that, never at night. With an
Expo project id (`extra.eas.projectId`) it also registers its address with GML at
every start; without one, as in every build today, nobody is asked for an
address and the screen says so. When she signs out or another person signs in,
the reminder is removed and the address given up. For iPhones the push
entitlement is off in `app.json` (`enableRemoteNotifications`) until then.

## What the app does not do yet

- RTT: teach-backs, mentorship and observation are on the website, and so are
  certificates and practice quizzes.
- It has no camera button. A photo or PDF is chosen with the phone's own file
  picker, which offers the camera only where the system does.
- A photo is not made smaller: one over 9 MB is not taken.

## Photos and PDFs as evidence

`POST /api/app/v1/files` takes one file with an id the phone chose, and
`DELETE /api/app/v1/files/{id}` takes one off; the website's own rules apply
(`lib/workbook/files.ts`). The same id twice stores one file.

On the phone a file is added and removed without a network. Before a photo is
kept, what its camera wrote beside the picture (place, time, make) is cut out;
only which way up it is stays. It is kept in the account's private folder until
the server has it, then deleted. A submission waits for the files it names. A
file the server refuses is kept and shown.

## Unsent work

It stays on the phone through an expired session, a deactivated login and an
offline period that has run out, and goes at the next successful contact.
When the phone is full it says so on every screen: what was just done is not
kept, what is shown is, and reading goes on.
Sign-out offers to keep it, encrypted and locked to that account, or to delete
it. A lost phone takes with it whatever it had not yet sent.

## What the phone keeps

- One database and one folder of videos, pictures and PDFs for each account. The database is encrypted
  (SQLCipher); its key is in the secure store. The app refuses to open it if
  SQLCipher is not in the build.
- Nothing of the app goes into a backup or is copied to a new phone, because
  the key would stay behind and her work could not be opened there. Android:
  `allowBackup` is off, and `plugins/nothing-to-copy.js` leaves everything out of
  the copy from phone to phone too (Android 12 and later). iOS: the databases and
  the files are marked at every start (`modules/leave-out-of-backup`, a few lines
  of Swift). **That Swift was written without a Mac: it was never compiled and
  never run.** Apple's pages do not say whether the mark also counts when a new
  iPhone is set up directly from the old one. If the databases arrive without
  their key, the app says that the saved work cannot be opened.
- The app does not hide its picture in the list of recent apps, and does not
  prevent screenshots.
- On iOS the picker leaves its own copy of a photo, place and all, in the app's
  temporary folder. The app deletes it after reading. Never run on an iPhone.
- The offline period can be made longer by somebody who turns the clock back
  before every opening (`src/core/offline.ts`). Access ends at the next contact.
- An answer to a practice question that was never sent goes with a sign-out. It
  is not her work and is never marked.
- A change and its place in the send queue are written in one transaction.
  Upgrades of the database never drop or empty the tables that hold work.
- Sign-out removes the account's data when everything has been received;
  otherwise the person chooses to keep it or delete it.
- A video, a picture or a PDF is kept only when its rights record allows it, and only
  when the learner asks for it. It is checked against the server's size and
  checksum before it counts as downloaded. Any other picture is shown while
  connected and is never written to the phone; any other PDF is in the app's
  cache while its screen is open. A PDF is not handed to another app.
- A whole module can be downloaded at once. The size of what is missing is shown
  first, the files come one after the other, and it can be stopped and gone on
  with. A full phone stops the downloads and never takes the 500 MB kept free
  for writing.

## Video copies

The worker makes one 360p MP4 for each video that is approved and may be kept
offline (job `offline_copy`, queue `transcode`), stores it in `videos-original`
under `offline/<media id>/<sha256>-<random id>.mp4` and names it on the media
record. The source's metadata is not copied. A copy that fails for good is tried
again when the media record changes.

The row in `files` is written before the upload. The worker's housekeeping
removes a copy that no media record names and that is older than a day: the
object goes, then the row is marked deleted.

## Videos that may not be kept

`GET /api/app/v1/media/{id}/play` answers with a playlist inside a `data:`
address, so the player needs no token and no token goes to Storage. The links to
the pieces of video are signed for a short time. Nothing is written to the
phone. Android's player reads such an address. Whether an iPhone's player does is
not known: look at it on the first iPhone. If it does not, iOS needs one address
on the server with a short ticket for this person and video, as for interactive
modules; downloaded videos are not concerned.

## Checked in a virtual phone

Android 13 on this computer, invented people, 23 and 24 December 2026.

Development build, with the JavaScript of `adc3b43d`:

- sign-in; the database file cannot be read without its key; Hindi, Bhoti and text at 200 %; every tab and the screens under *Me*;
- an answer, an activity with a table and a photo, and a task with a photo, all written and sent in airplane mode with the app ended in between: each reached the server once, the photos without a place;
- changes asked for by a trainer on the phone, a second attempt, an RTT quiz, a PDF and a video without internet;
- the same answer changed on two devices: both texts shown, "keep both" joined them;
- signing out with unsent work kept locked, another person on the same phone (no trace of the first), the first one back;
- a download cut and the app ended in its second piece: it went on from that piece;
- withdrawn while words were waiting: refused with the reason, the words still there to copy;
- an invented interactive module: its window inside the app, an answer, the window closed, the result on the server and in the subject; opened a second time; the button off in airplane mode;
- the reminder, the phone's clock set back, the app installed over itself with unsent work, a closed app woken by Android.

Release build of `adc3b43d` (signed with a throw-away key): starts without the
development tools, says when no server answers, is not debuggable, allows no
unencrypted traffic, and asks for no shared storage and no drawing over other
apps. It has not talked to a server: a release build takes only `https`.

A virtual phone takes only the `x86_64` build, a real one the `arm64-v8a` build.

## Not checked on a real device

Everything that needs one: the Keystore of a real phone, moving to a new phone,
background sync, an interrupted or resumed download on a mobile network, low
storage, speed on an old phone, video playback and captions, the camera and the
file picker, TalkBack and touch target sizes, and iOS.

Interactive modules: a real package of the usual tools, whether results arrive
when the app goes to the background in the middle, whether iOS and Android keep
the window's cookie while she is away. The first time, Chrome shows its own terms
before the module. Who takes more than 60 seconds there finds the page that asks
to press *Open lesson* again.
