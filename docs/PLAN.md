# PLAN — Iris technical design

Platform API names marked **verify** must be checked against the Firebase AI Logic hybrid guides in Phase 0.

## 1. Architecture

```
 Android (Kotlin)          iOS (Swift)               Web PWA (Chrome desktop)
 ┌───────────────┐        ┌───────────────┐         ┌─────────────────────────┐
 │ Composer      │        │ Composer      │         │ Volunteer / family desk │
 │ Family board  │        │ Family board  │         │ Triage, board, digest   │
 │ Guide Q&A     │        │ Guide Q&A     │         │                         │
 └──────┬────────┘        └──────┬────────┘         └──────────┬──────────────┘
        │  Firebase AI Logic hybrid (prefer on-device → cloud fallback)      │
        ▼                        ▼                                ▼
  Gemini Nano (on-device)  Apple Foundation Models        Gemini Nano in Chrome
        └───────────── cloud: Gemini via Firebase AI Logic ───────┘
  App Check · Remote Config · Firestore (offline persistence) · Auth (anonymous)
  Shared: spec/codec (schema + golden vectors) · guides/ (packed official texts)
```

## 2. Inference routing

| Task | Mode | Why |
|---|---|---|
| Status extraction (voice/text → fields) | prefer on-device | must work offline; short input |
| Incoming status → board line | none (deterministic decode) | codec is exact |
| Free-text message triage | prefer on-device | privacy, offline |
| Guide Q&A | prefer on-device, extractive | offline; must cite |
| Announcement digest, translation | prefer in-cloud | long input; only useful online |

Web: `getGenerativeModel(ai, { mode: InferenceMode.PREFER_ON_DEVICE, inCloudParams: { model } })` from
`firebase/ai` (identifiers confirmed in the Firebase blog post); Android/iOS equivalents **verify**. A UI badge
shows `on-device` or `cloud` per answer.

## 3. Status codec (`spec/codec/schema.json`, implemented per platform)

ASCII only — Turkish characters would switch SMS to UCS-2 and cut the limit from 160 to 70 characters.

```
I1|<state>|P<n>|J<n>|B<n>|N<needs>|G<geohash7>|T<yyMMddHHmm UTC>|U<name≤12>|C<crc2>
```

| Field | Values |
|---|---|
| state | `S` safe · `H` need help · `T` trapped · `I` injured person with me · `U` unknown |
| `P` | people with me 0–9 |
| `J` | injured with me 0–9 |
| `B` | building 0 ok · 1 damaged · 2 collapsed · 3 we are outside |
| `N` | needs: any of `W` water · `F` food · `M` medicine · `X` shelter · `C` charging · `E` rescue |
| `G` | 7-char geohash (~150 m) — only if the user adds location |
| `T` | UTC time |
| `U` | ASCII-folded name |
| `C` | 2-char base32 CRC over the rest |

Example: `I1|H|P2|J1|B2|NWE|Gsxk9g3w|T2611181605|UAyse|C7K` (≈ 48 chars) + a short ASCII human line in the
same SMS. Decoding is pure and identical everywhere; golden vectors in `spec/codec/golden.json`.

Flow: model returns JSON matching the field schema (structured output where supported; otherwise strict JSON
prompt) → validator (types, ranges, enums) → encoder → user reviews → system SMS composer opens with the text.

## 4. Guide pack and Q&A

- `guides/<lang>/` holds official public preparedness texts (source URL, publisher, date, licence), chunked into
  ≤ 600-character passages with ids.
- Retrieval is deterministic: BM25 over passages (no embeddings needed offline) → top 3.
- Model prompt: answer in ≤ 4 sentences **using only quoted sentences from the passages**; output must contain
  at least one exact passage substring; otherwise show the passages themselves.
- No passage above the score threshold → "This isn't in the guide. Call 112." Medical questions beyond the
  guide's first-aid basics get the same answer.

## 5. Family board

Statuses arrive by SMS (user shares/pastes; Android can read the shared text), by Firestore when online, or by
QR. Board: one row per person: state, last time, place (if shared), needs. Conflicts resolved by latest `T`.
Firestore offline persistence keeps the board on device; sync on reconnect.

## 6. Web desk (Chrome)

Volunteer pastes or imports messages (CSV, chat export). On-device triage labels each: `rescue · medical ·
supplies · info · duplicate`, extracts address/people count, groups duplicates. Nothing leaves the machine
unless the volunteer exports. Large batches or unsupported browsers fall back to cloud with a visible badge and
a privacy notice.

## 7. Firebase products

| Product | Use |
|---|---|
| AI Logic | all model calls (hybrid) |
| App Check | required; Play Integrity (Android), App Attest/DeviceCheck (iOS), reCAPTCHA (web); debug tokens for judges |
| Remote Config | guide-pack version, prompt templates, thresholds, feature flags |
| Firestore | family groups and board sync, offline persistence |
| Authentication | anonymous; optional phone/email link to join a family group |

## 8. Risks

| Risk | Mitigation |
|---|---|
| On-device model not present on judge's device | Cloud fallback + badge; demo video on supported devices |
| Small model makes field errors | Strict schema + validator + user review before sending |
| Guide licences | Use public-domain/permissive sources; store attribution |
| Three platforms in 12 days | Web + Android first; iOS composer/board minimum |
| SMS reading permissions | No SMS permission: users share/paste text; sending via system composer |
