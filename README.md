# Iris — when the network falls, the message still gets through

Iris is an earthquake-ready messenger and guide that keeps working **when the network doesn't**. It runs on
**Android, iOS and Web (Chrome)** and uses **Firebase AI Logic hybrid inference**: an on-device model
(Gemini Nano on Android and Chrome, Apple Foundation Models on iOS) works offline, and the same calls fall back
to Gemini in the cloud when a connection is available.

Built for **#BuildHybridAI 2026**.

| Feature | Offline (on-device) | Online (cloud) |
|---|---|---|
| Safe-status composer | Voice/text → validated status → one GSM-7 SMS code + readable line; opens the system SMS composer (Iris never sends on its own) | Translation of the readable line |
| Family board | Paste/share/QR incoming statuses → who is safe, who needs help (latest time wins) | Firestore family sync |
| Guide answers | BM25 over bundled official guides; the answer must quote a stored passage, otherwise "not in the guide — call 112" | Longer explanations from the same passages |
| Announcement digest | — | Long announcements summarised, translated |
| Prepare mode | Household plan, meeting points, go-bag, ready-made "I'm safe" SMS | Plan sync with the family |
| Volunteer desk (Web) | On-device triage of pasted messages (rescue · medical · supplies · info · duplicate) | Cloud for large batches, with a visible badge |

Every answer shows an **on-device / cloud** badge.

## How Firebase AI Logic is used

| Task | Mode |
|---|---|
| Status extraction, guide answers, triage | `PREFER_ON_DEVICE` |
| Digest, translation, guide explanations | `PREFER_IN_CLOUD` |

- Web: `getGenerativeModel(ai, { mode: InferenceMode.PREFER_ON_DEVICE, inCloudParams })` — `apps/web/src/firebase/ai.ts`
- Android: `firebase-ai` + `firebase-ai-ondevice` — `apps/android/app/src/main/java/app/iris/firebase/Ai.kt`
- iOS: `FirebaseAILogic` + Apple Foundation Models — `apps/ios/Iris/Firebase/AI.swift`

Model output is always validated against a schema before use; the status codec itself is deterministic and
identical on all three platforms (golden vectors in `spec/codec/golden.json`).

Other Firebase products: **App Check** (required for every AI call), **Remote Config** (guide version, prompts,
retrieval thresholds, cloud model), **Firestore** (family board and plan sync, offline persistence),
**Authentication** (anonymous).

## Repository layout

```
spec/            status codec schema + golden vectors, prompt templates, Remote Config defaults
guides/          bundled official preparedness guides (TR, EN) with source, publisher, date, licence
packages/core    TypeScript shared logic (codec, validator, BM25, answer guard, board, triage)
apps/web         PWA desk (React + Vite)
apps/android     Android app (Kotlin, Jetpack Compose) + :core module
apps/ios         iOS app (SwiftUI, XcodeGen) + IrisCore Swift package
tests/           cross-platform spec tests (TypeScript)
firestore.rules  Firestore security rules
```

## Setup

All offline features (composer with manual form, board, guide Q&A, prepare mode) work **without any Firebase
configuration**. Cloud features need a Firebase project with AI Logic, App Check, Remote Config, Firestore and
anonymous Auth enabled.

### Firebase configuration (optional, for cloud features)

1. Put the web app config in `config/firebase.json` (web config is public by design) and the project id in
   `.firebaserc`.
2. Android: download `google-services.json` to `apps/android/app/` (gitignored).
3. iOS: download `GoogleService-Info.plist` to `apps/ios/Iris/` (gitignored) and re-run `xcodegen generate`.
4. Publish `spec/remote-config.json` keys as Remote Config parameters and deploy rules:
   `pnpm deploy:rules`.

### App Check debug tokens (for judges)

Create a debug token in the Firebase console (**App Check → Apps → ⋮ → Manage debug tokens**), then:

- **Web:** Settings → *App Check debug token* → paste → reload.
- **Android (debug build):** Settings → paste the token → restart the app. (Without one, the app logs a
  generated secret to Logcat that you can register instead.)
- **iOS (Debug build):** Settings → paste the token → restart the app. (Without one, the SDK prints a
  generated token to the Xcode console.)

Tokens are kept only on the device; they are never committed.

### Web (Chrome desktop)

Requires Node ≥ 20 and pnpm 9.

```bash
pnpm install
pnpm dev            # http://localhost:5173
pnpm build          # production build in apps/web/dist
```

For on-device inference enable Chrome's built-in Prompt API (Gemini Nano):
`chrome://flags/#prompt-api-for-gemini-nano` and `chrome://flags/#optimization-guide-on-device-model`.

### Android

Requires JDK 17 and the Android SDK (API 36). Gemini Nano on-device requires a supported device (AICore).

```bash
cd apps/android
./gradlew installDebug
```

### iOS

Requires Xcode 26 and iOS 26 (Apple Intelligence-capable device for on-device inference).

```bash
brew install xcodegen
cd apps/ios && xcodegen generate && open Iris.xcodeproj
```

## Tests

```bash
pnpm test                                   # spec tests + web app tests
cd apps/android && ./gradlew test           # Kotlin codec/core + app unit tests
cd apps/ios/IrisCore && swift test          # Swift codec/core tests
cd apps/ios && xcodegen generate && xcodebuild -scheme Iris \
  -destination 'platform=iOS Simulator,name=iPhone 17 Pro' test   # iOS app tests
```

All three implementations run against the same golden vectors in `spec/`.

## Safety

Iris is **not** an emergency or medical service and is **not affiliated** with AFAD, Kızılay or any authority;
guides are cited as public documents. In an emergency call **112**. Iris never sends messages on its own, and
location is included only when the user adds it.

## Licence

[Apache License 2.0](LICENSE)
