# PRD — Iris: when the network falls, the message still gets through

| | |
|---|---|
| Hackathon | **#BuildHybridAI 2026** — Google (Firebase), managed by Devpost |
| Link | https://firebasehybridaihackathon.devpost.com/ · Rules: https://firebasehybridaihackathon.devpost.com/rules |
| Deadline | Nov 30, 2026 14:00 PT (Istanbul Dec 1, 01:00) |
| Prizes | Grand $10,000 · 1st runner-up $7,000 · 2nd runner-up $4,000 · Best iOS $3,000 · Best Android $3,000 · Best Web/Chrome $3,000 |
| Entry | Multi-platform build (Android + iOS + Web) — "apps that run across multiple platforms will be given strong consideration for the Grand Prize" — plus eligibility for each best-platform prize |
| Name | *Iris* (Ἶρις): messenger of the gods, who travelled the rainbow between sky and earth when no one else could. Iris carries your message across a broken network. |

---

## 1. Problem

Istanbul and much of Türkiye live with earthquake risk; the February 2023 earthquakes showed what happens to
communication in the first hours: mobile data saturates or fails, apps that need the cloud stop working, and
families can't find each other. The same is true after earthquakes, floods and storms worldwide.

What still works, at least intermittently: **SMS**, short connectivity windows, and the phone itself.

Today's apps are built cloud-first. Their AI features — the ones that could turn a panicked voice note into a
clear message, or answer "what do I do now?" — are exactly the ones that fail when they're needed.

## 2. Solution

| Feature | Offline (on-device model) | Online (cloud fallback / enhancement) |
|---|---|---|
| **Safe-status composer** | Voice or text ("ben iyiyim, annem yanımda, bina hasarlı, Kadıköy") → structured status → **one-SMS code** + human-readable line | Same, plus translation of the human line into family members' languages |
| **Family board** | Paste/forward incoming SMS statuses → parsed → who is safe, who needs help, last seen | Firestore sync when any connection appears |
| **Guide answers** | Q&A strictly from stored official preparedness guides, with the passage quoted | Longer explanations from the same guides; more languages |
| **Announcement digest** | — | Long official announcements summarised into 3 lines with links |
| **Prepare mode** (before a disaster) | Household plan, meeting points, go-bag checklist | Sync plan with family |
| **Volunteer desk (Web, Chrome)** | On-device summarisation and triage of incoming messages — private data stays on the volunteer's machine | Cloud for bulk/long items |

**Why hybrid is the point, not a feature:** on-device is the only thing that works offline and keeps sensitive
messages private; cloud covers devices without a local model and heavy tasks once the network returns. One
Firebase AI Logic call path, two worlds.

## 3. Users

| User | Moment | Iris gives |
|---|---|---|
| Person in the affected area | No data, low battery, panic | One-tap voice → one SMS that says everything |
| Family abroad / in another city | Many unclear messages | A clear board of who is safe |
| Neighbourhood volunteer | Flood of requests | Private on-device triage on a laptop |
| Everyone, before | "We should make a plan" | 10-minute household plan |

## 4. Goals

- **G1** Status composer works in airplane mode on Android (Gemini Nano) and iOS (Apple Foundation Models).
- **G2** The SMS code round-trips across platforms (Android ↔ iOS ↔ Web) with identical results.
- **G3** Guide answers cite the stored passage; out-of-guide questions return "not in the guide — call 112".
- **G4** Automatic cloud fallback on devices without a local model; visible "on-device / cloud" badge.
- **G5** Web desk triages 50 incoming messages on-device in Chrome.
- **G6** App Check, Remote Config, Firestore and Auth all in use.

## 5. Judging alignment

| Criterion | Iris |
|---|---|
| Technological implementation | Hybrid inference on three platforms; offline-first architecture; shared deterministic codec; App Check + Remote Config + Firestore + Auth |
| Design | One calm flow per moment: compose, read, ask, prepare |
| Potential impact | Specific audience (earthquake-risk regions; Türkiye first), specific failure (cloud-only apps fail offline) |
| Quality of the idea | Uses on-device AI for the one situation where cloud is impossible, not as a cost trick |

## 6. Business and sustainability

Free for individuals. Partnerships with municipalities, employers (staff safety check-ins) and NGOs for the
volunteer desk; white-label status codec for other emergency apps.

## 7. Safety and honesty

Not a medical or official emergency service; always shows "call 112". Guides are public documents cited by
source and date. No location sharing without the user's action. Demo uses simulated scenarios.
