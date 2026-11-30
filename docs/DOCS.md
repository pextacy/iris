# DOCS — Iris reference

Facts gathered 2026-11-18 from the Devpost pages and Firebase docs. **verify** = confirm in Phase 0.

## 1. Hackathon

| Item | Value |
|---|---|
| Name | #BuildHybridAI 2026 |
| Sponsor / admin | Google LLC · Devpost, Inc. |
| Page | https://firebasehybridaihackathon.devpost.com/ |
| Rules | https://firebasehybridaihackathon.devpost.com/rules |
| Resources | https://firebasehybridaihackathon.devpost.com/resources |
| Participants | 3,128 (2026-11-18) |
| Submission period | Nov 11, 2026 13:30 PT – **Nov 30, 2026 14:00 PT** (Istanbul Dec 1, 01:00) |
| Judging / winners | Dec 10–16, 2026 · winners ~Dec 21, 2026 |
| Eligibility | Age of majority; open to everyone except residents of Brazil, Italy, Quebec, Crimea, Cuba, Iran, Syria, North Korea, Sudan, Belarus, Russia (and others listed in the rules). Turkey not excluded. Individuals, teams, organisations. |
| Prizes | Grand $10,000 (+ interview, blog, social) · 1st runner-up $7,000 · 2nd runner-up $4,000 · Best iOS $3,000 · Best Android $3,000 · Best Web/Chrome $3,000 |
| Multi-prize rule | not found on the page — **verify** whether one submission can win Grand + a platform prize |

**What to build:** a Gen AI app using Firebase AI Logic (+ supported Firebase products such as App Check,
Remote Config, Firestore, Authentication) for at least one platform: Web (Chrome) with Gemini Nano 4, Android
with Gemini Nano 4, or iOS with Apple Foundation Models, all through Firebase AI Logic. Multi-platform apps get
strong consideration for the Grand Prize. App Check is required (debug tokens accepted). Any AI coding tool
allowed as long as the app's AI runs on Firebase AI Logic.

**What to submit:** working project · selected platform(s) · for existing apps, what was built in the period ·
text description (how Firebase AI Logic is used, features, value proposition) · public GitHub/GitLab repo with
all code, assets and instructions, showing Firebase AI Logic **imported and called at runtime** · **open-source
licence** visible in the repo About section (Apache preferred) · demo video ≤ 3 min showing the app on its
platform(s).

**Judging:** Technological Implementation · Design · Potential Impact · Quality of the Idea.

**Build session recording / Quota accounts:** see resources page; Google Quota Account form
https://forms.gle/uPcDhaYW3iVo2AYw5 (ID verification required).

## 2. Firebase AI Logic

| Item | Value | Source |
|---|---|---|
| Overview | https://firebase.google.com/products/firebase-ai-logic | resources |
| Hybrid docs | https://firebase.google.com/docs/ai-logic/hybrid | resources |
| Web get started | https://firebase.google.com/docs/ai-logic/hybrid/web/get-started | resources |
| iOS get started | https://firebase.google.com/docs/ai-logic/hybrid/ios/get-started | resources |
| Android (video) | https://www.youtube.com/watch?v=UHYXjmWW0PQ | resources |
| Gemini Nano direct access (Android) | https://developers.google.com/ml-kit/genai/prompt/android/get-started | resources |
| Chrome guide | https://developer.chrome.com/docs/ai/firebase-ai-logic | resources |
| Concept post | https://firebase.blog/posts/2025/10/understand-ai-logic-hybrid-inference/ | resources |
| Agent skills | https://firebase.google.com/docs/ai-assistance/agent-skills | resources |
| Production checklist | https://firebase.google.com/docs/ai-logic/production-checklist | resources |
| Web identifiers | `initializeApp` (`firebase/app`); `getAI`, `GoogleAIBackend`, `getGenerativeModel`, `InferenceMode.PREFER_ON_DEVICE`, `InferenceMode.PREFER_IN_CLOUD`, `inCloudParams`, `generateContent()`, `response.text()` (`firebase/ai`) | Firebase blog |
| Modes | prefer on-device · prefer in-cloud · restrict to one source | hybrid docs |
| On-device benefits | privacy, local context, no-cost inference, offline functionality | hybrid docs |
| Structured output | covered for Android and Web | hybrid docs |
| App Check | **enforced for Firebase AI Logic in all projects since Nov 2, 2026** | Firebase docs banner |
| Android/iOS API names, model availability checks, download behaviour | **verify** | |

## 3. Problem and guide sources (verify licences)

| Topic | Source |
|---|---|
| Türkiye earthquake preparedness | AFAD public guidance (afad.gov.tr) — cite, don't imply affiliation |
| First aid basics | Türk Kızılay public material; IFRC public first-aid guidance |
| English guides | Ready.gov earthquake pages (US government, public domain) |
| SMS encoding | GSM 03.38 7-bit alphabet; UCS-2 limit 70 characters per SMS |
| Emergency number (TR) | 112 |

## 4. Iris constants

| Name | Default |
|---|---|
| Geohash precision | 7 (~150 m) |
| SMS budget | 160 GSM-7 characters (code ≤ 60 + ASCII human line) |
| Passage size | ≤ 600 characters |
| Retrieval | BM25, top 3, score threshold from Remote Config |
| Answer length | ≤ 4 sentences, must quote a passage |
| Triage labels | rescue · medical · supplies · info · duplicate |
