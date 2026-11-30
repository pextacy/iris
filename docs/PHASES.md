# PHASES — Iris delivery plan

Today: 2026-11-18 · Deadline **Nov 30, 2026 14:00 PT** (Istanbul **Dec 1, 01:00**) · target submit **Nov 30,
18:00 Istanbul**.

Owner rules: **no git commit/push without explicit approval** · **tests are written and run in the final build
phase (Phase 4)** · **no `.env` files** · README and licence file only at ship time, with approval.

---

## Phase 0 — Set up (Nov 18–19)

- [ ] Register on Devpost; optionally request a Google Quota Account.
- [ ] Firebase project; App Check (debug tokens), Remote Config, Firestore, Auth.
- [ ] Confirm on-device availability on the devices we have: Chrome desktop Gemini Nano; an Android device
      with Gemini Nano; an iPhone with Apple Foundation Models. Record: `________`
- [ ] Verify Android/iOS hybrid API names; ask on Discord whether one submission can win Grand + a platform
      prize.
- [ ] Collect guide texts (TR + EN) with source, date, licence.

**Exit:** a hello-world hybrid call runs on web and Android with the on-device/cloud badge.

## Phase 1 — Codec + web desk (Nov 19–22)

- [ ] `spec/codec` schema + golden vectors; TS encoder/decoder.
- [ ] Web PWA: status composer, family board, guide Q&A (BM25 + extractive answer).
- [ ] Volunteer desk: on-device triage of pasted messages.

**Exit:** web composer works offline in Chrome with Gemini Nano; desk triages 50 messages.

## Phase 2 — Android (Nov 22–25)

- [ ] Kotlin codec (golden vectors), composer with voice input, system SMS composer intent.
- [ ] Family board with share/paste parsing; Firestore offline persistence.
- [ ] Guide Q&A offline; Remote Config for guide version.

**Exit:** Android in airplane mode composes a status; web decodes it identically.

## Phase 3 — iOS + polish (Nov 25–27)

- [ ] Swift codec, composer, board (minimum viable), Apple Foundation Models via Firebase AI Logic.
- [ ] Prepare mode (plan, meeting point, go-bag) on all three.
- [ ] Turkish + English UI copy; accessibility pass.

**Exit:** the same status round-trips Android → iOS → Web.

## Phase 4 — Tests (final build phase) (Nov 27–28)

Per the owner, the suite is written and run now, after the features exist.

- [x] `tests/codec.test.ts` + Android/iOS unit tests on the same golden vectors (round-trip, CRC, ASCII
      folding, length budget).
- [x] `tests/validator.test.ts` — out-of-range/enums rejected before encoding.
- [x] `tests/retrieval.test.ts` — BM25 ranking, threshold → "not in the guide".
- [x] `tests/answer-guard.test.ts` — answers without a passage quote are replaced by passages.
- [x] `tests/board.test.ts` — latest-time conflict resolution.
- [x] Fix failures until green.

**Exit:** all suites green on all three platforms.

## Phase 5 — Ship (Nov 29–30)

- [x] README (setup for judges, App Check debug token steps) and Apache-2.0 `LICENSE` written locally.
- [ ] With owner approval: push the public repo.
- [ ] Demo video ≤ 3 min showing all three platforms.
- [ ] Devpost: platforms selected (all three), description (how AI Logic is used, features, value), repo, video.

---

## Demo video (≤ 3 min)

1. 15s: "After the 2023 earthquakes, mobile data died first. Cloud AI died with it."
2. 45s: Android, airplane mode. Voice note in Turkish → status → one SMS → system composer. Badge: on-device.
3. 30s: iPhone receives the text → family board shows "Ayşe: needs help, 2 people, building collapsed".
4. 30s: Guide Q&A offline: "Gaz kokusu var, ne yapmalıyım?" → quoted official guidance + source. Out-of-guide
   question → "call 112".
5. 30s: Network returns → cloud digest of a long announcement + translation. Badge: cloud.
6. 30s: Web desk in Chrome: 50 messages triaged on-device; privacy note. Close.

## Submission checklist

- [ ] Platforms: Web (Chrome), Android, iOS · [ ] Firebase AI Logic imported and called at runtime in all three
- [ ] App Check + Remote Config + Firestore + Auth in use · [ ] public repo + licence (approved) · [ ] video ≤ 3
  min · [ ] description: AI Logic usage, features, value proposition
