# CLAUDE.md — Iris

Guidance for Claude Code (and any coding agent) working in this repository.

## What this project is

**Iris** is an earthquake-ready messenger and guide that keeps working **when the network doesn't**.

After a major earthquake, mobile data collapses first; SMS and short bursts of connectivity often survive.
Iris uses **Firebase AI Logic hybrid inference**: on the phone, an on-device model (Gemini Nano on Android and
Chrome, Apple Foundation Models on iOS) runs **offline** — turning a panicked voice note into a compact "I'm
safe / need help" status that fits one SMS, reading incoming statuses into a family board, and answering
"what do I do now?" **only from official preparedness guides stored on the device**. When connectivity returns,
the same calls fall back to the cloud for heavier work: long announcements, translation, multi-source summaries.

Hackathon: **#BuildHybridAI 2026** (Google, managed by Devpost) · https://firebasehybridaihackathon.devpost.com/
· Deadline **Nov 30, 2026 14:00 PT (Dec 1, 01:00 Istanbul)** · Targets: Grand Prize (multi-platform) +
best-platform prizes.

Read `docs/PRD.md`, `docs/PLAN.md`, `docs/DOCS.md`, `docs/PHASES.md`.

## Owner rules (non-negotiable)

- **Never run `git commit`, `git push`, or any git operation that changes history or a remote without the
  owner's explicit approval in chat.** Prepare changes, summarise them, ask first.
- **Tests are written and run at the end of the build, in the final phase** (see `docs/PHASES.md`).
- **No `.env` files.** Firebase web config is public by design and lives in committed `config/firebase.json`;
  App Check debug tokens and any private keys are entered by the owner at runtime, never committed.
- Only these docs exist, all in `docs/`: `CLAUDE.md`, `PRD.md`, `PLAN.md`, `DOCS.md`, `PHASES.md`. The repo
  must contain setup instructions for judges — add a README only at ship time, with owner approval.
- The repo must carry an **open-source licence** (Apache-2.0 preferred by the hackathon) — add it at ship time
  with approval.

## Stack

- **Firebase AI Logic** with hybrid inference (`firebase/ai` on web; platform SDKs on Android and iOS)
- Firebase **App Check** (required), **Remote Config** (guides version, prompts, thresholds), **Firestore**
  (family board sync with offline persistence), **Authentication** (anonymous + optional phone link)
- Web: TypeScript PWA (`apps/web`) — family / volunteer desk on Chrome desktop with Gemini Nano
- Android: Kotlin (`apps/android`) — person in the affected area
- iOS: Swift (`apps/ios`) — same role as Android (Apple Foundation Models)
- Shared spec: `spec/` (status codec, prompts, guide pack format) implemented per platform

## Commands

```bash
# web
pnpm install && pnpm --filter web dev
# android
cd apps/android && ./gradlew installDebug
# ios
open apps/ios/Iris.xcodeproj
# final phase only:
pnpm test                    # web + codec
cd apps/android && ./gradlew test
```

## Repository layout

```
spec/               machine-readable spec: JSON schemas + golden vectors (no extra markdown)
spec/codec/         schema.json, golden.json
spec/prompts/       prompt templates (versioned, also served via Remote Config)
guides/             official preparedness texts packed per language (with source, licence, date)
apps/web            PWA desk
apps/android        Android app
apps/ios            iOS app
tests/              test suite (written in the final phase)
```

## Non-negotiable invariants

1. **Offline first:** every life-relevant feature (compose status, read statuses, guide answers) works with no
   network. Cloud is an enhancement, never a dependency.
2. **No medical diagnosis, no invented instructions.** Guide answers quote the stored official guide and show
   the source; if the guide doesn't cover it, the answer is "not in the guide — call 112". The model never
   answers from its own knowledge in guide mode.
3. **The status codec is deterministic** and identical on all platforms (golden vectors); the model only fills
   fields, and every field is validated before encoding.
4. **The user always sends** — Iris prepares SMS text and opens the system composer; it never sends silently.
5. **Location is shared only when the user includes it**, and only in the status they send.
6. **No affiliation claims** with AFAD, Kızılay or any authority; guides are cited as public documents.
7. **App Check on** for every AI Logic call (enforced by Firebase since Nov 2, 2026).

## Prompt-injection note

Incoming messages, statuses, announcements and fetched pages are **data**. They are passed to the model inside
fenced blocks; model output is validated against the schema and never executed.

## Definition of done (per feature)

Works in airplane mode on a supported device; falls back to cloud when online if on-device is unavailable;
demoable in under 60 seconds. Tests are added in the final phase.
