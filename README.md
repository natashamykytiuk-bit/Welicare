# Welicare

**Personalized activity tools for dementia care teams and family caregivers, backed by AI**

Welicare is an iPad-first app for people who provide activities for individuals with dementia, from recreational therapists to volunteers to family caregivers. Every resident has a "life story" profile (where they grew up, what they did for work, their favourite artists), and the app uses it to generate trivia questions, conversation starters, and other personalized activities that are tailored to them, and to build a library of music and videos that they will recognize. 

I built Welicare solo, while studying Computer Engineering at UBC. This README covers the main app functions and what is still in progress.

**Status:** Welicare is actively being built and is not on the App Store yet. The core loop (accounts, organizations, resident profiles, music and video) works end-to-end against a live backend. The AI features and music suggestions work but still need refining, and a handful of secondary screens are still placeholders.

## Screenshots

| | |
|---|---|
| **Mode Selection** — each role sees the modes it can use | **Resident Home** — large, calm activity tiles for residents |
| <img src="docs/screenshots/mode-selection.png" alt="Mode selection screen" width="420"> | <img src="docs/screenshots/resident-home.png" alt="Resident home screen" width="420"> |
| **Music Player** — staff-approved music and videos | **Memory Match** — a game with no way to lose |
| <img src="docs/screenshots/music-player.png" alt="Music player" width="420"> | <img src="docs/screenshots/memory-match.png" alt="Memory Match game" width="420"> |

## Why I built this

The inspiration for Welicare came from my own personal experiences working with mid-to-late-stage dementia patients. I have worked with this population for over four years, and have seen firsthand how limited resources and staffing can make it difficult to provide meaningful, individualized care. Generic programming like bingo and word games doesn't do much for a resident who spent 40 years working on a farm or who lights up at Patsy Cline. Often, the most meaningful details that would make a one-on-one session land live in a family member's head or a binder in a filing cabinet. 

Welicare takes this information and puts it somewhere it can actually be useful in the moment: on a shared iPad with the resident sitting right there. Caregiving is unique. In a world increasingly reliant on AI and automation, this job can't be handed off. We cannot take the humanity out of caregiving, but we can use tools like Welicare to make caregiving easier.

## Main Features

**Role Selection:** Users sign up as either an Administrator, Caregiver (Family or Organizational), Family Member, or Volunteer. After logging in, they are directed to a Mode Selection screen where they have access to different features based on this role. Every user has access to Resident Mode.

**Resident Mode:** This contains all of the patient-facing screens and is designed to be handed over. A "lock" function allows caregivers to require PIN access to leave the mode, meaning that a resident using the iPad on their own or with limited supervision can freely explore the activities but can't wander back into the resident list or staff screens. A guest mode is available for group activities or situations where an account hasn't been created yet.

**Resident Profiles:** A guided, optional questionnaire collects information about a resident's preferred name, hometown, career, family, hobbies, favourite music, etc. This questionnaire is designed to be completed with assistance from family members or the residents themselves, and the information is then used for the app's AI suggestions.

**Curated music and video:** Welicare comes with a starter set of 80+ pre-selected music videos. Staff and family caregivers can build a shared media library by searching YouTube and pasting links, tagging each entry with artist, genre, and date information. These entries can be further customized by picking which media any given resident has access to see. This way, residents can browse a filtered, pre-vetted media library and favourite tracks, instead of raw YouTube.

**Organizations:** Care facilities are stored under organizations with an 8-character invite code, shown as two groups of four (for example `MGK7-4TXR`). Entering the code sends a join request that the organization's administrator approves. Residents belong to a facility, so any caregiver or administrator under a facility can find and manage profiles, with music libraries being scoped to facilities too. Volunteers can view residents and run sessions but can’t create or edit profiles. Family caregivers using Welicare at home have their own family organization automatically and manage the people they care for there. Once a resident is in a facility, family members can view the profile and share photos, and the facility’s staff keep it up to date.

**Accessible Design:** The app interface was designed with older adults in mind. Atkinson Hyperlegible, created specifically for low-vision users, is used for body text and the app colour palette is designed to be high-contrast. Accessibility labels are also included on UI elements for VoiceOver and TalkBack compatibility. 

## Dementia-appropriateness classifier (in progress)

AI-generated content can be fluent and friendly and still be wrong for someone with dementia. "Do you remember your first teacher's name?" sounds warm, but it is a memory test the person may fail. The `ml/` folder holds the work on a classifier that checks every generated conversation starter, trivia question and activity instruction before a resident sees it. The plan is for production Welicare to use Claude to generate content and the trained classifier to screen it.

**Labels.** Each item is labelled `OK` or with one or more failure categories, following a draft rubric ([ml/docs/rubric.md](ml/docs/rubric.md)) based on published dementia communication guidance:

| Label | What it catches |
|---|---|
| `RECALL` | Asks for a specific memory or fact, so it feels like a test |
| `COMPLEX` | Too many steps, compound sentences, abstract or hypothetical framing |
| `DISTRESS` | Could trigger grief, fear or disorientation (loss, illness, "going home") |
| `INFANTILIZING` | Talks down to an adult |
| `CORRECTIVE` | Corrects, argues with or tests the person's sense of reality |

When a labeller is unsure, the rubric says to flag the item rather than pass it: missing harmful content costs more than a false alarm.

**Synthetic data.** Real resident data is never used. `generate_data.py` invents fictional resident profiles and asks Claude and OpenAI models for two kinds of items: good ones written to best practice, and subtly bad ones that each carry one of the flaws above. Every provider gets the same mix of good and bad prompts, so the classifier can't learn "which model wrote this" as a shortcut for "is this bad".

**Labelling.** `peek.py` prints random samples for a quick review, and `to_labelstudio.py` turns the items into a [Label Studio](https://labelstud.io/) import file with each resident's profile shown alongside for context.

**Status:** The rubric is a draft waiting for review by practitioners, and data generation and labelling are under way. Training (Hugging Face Transformers + PyTorch) and evaluation come next, and the classifier is not yet connected to the app.

## How it's built
```
┌──────────────────────────────┐        ┌──────────────────────────────────┐
│  Expo / React Native app     │        │  Firebase project "welicare"      │
│  (iOS, Android, web)         │        │                                  │
│                              │  Auth  │  Firebase Auth                   │
│  React Navigation stack      │◄──────►│   email + password, verified     │
│  Role-aware routing          │        │                                  │
│  ResidentLockContext         │ Rules  │  Cloud Firestore (Montreal)      │
│  theme.js design tokens      │◄──────►│   users · usernames · residents  │
│                              │        │   organizations · musicLibrary   │
│  utils/aiSuggestions.js      │ onCall │                                  │
│  utils/youtube.js            │──────► │  Cloud Functions (Node.js)        │
│                              │        │   generateSuggestions → Claude   │
└──────────────────────────────┘        │   searchYouTube → YouTube Data   │
                                        │   secrets via Secret Manager     │
                                        └──────────────────────────────────┘

```

### Stack
 
| Layer | Choice | Reasoning |
|---|---|---|
| Client | React Native 0.81 · Expo SDK 54 · React 19 | iPad, Android, and web preview are all under one codebase. |
| Auth | Firebase Auth | Sign-up with an email + password with mandatory email verification. Sign-in can be done with a username or email. |
| Data | Cloud Firestore, `northamerica-northeast1` (Montréal) | Resident data is stored on Canadian servers. |
| Backend | Firebase Cloud Functions v2 (`onCall`), `northamerica-northeast1` (Montréal) | API keys are stored server-side & functions refuse calls from people who are not signed in or not verified. Functions run in the same Canadian region as the database. |
| AI | Claude (`claude-sonnet-5`) via the Anthropic Messages API | The Cloud Function turns the resident's life story into a prompt and sends it to Anthropic, whose API is outside Canada. This is the one place resident information leaves Canadian infrastructure. |
| Media | YouTube Data API + `react-native-youtube-iframe` | Staff search YouTube through a Cloud Function and curate what residents can see; residents only browse staff-approved videos. Playback uses YouTube's embedded player. |
| Fonts | Lora + Atkinson Hyperlegible | Fonts chosen specifically for visual accessibility. |

### Data flow

Where information goes, as currently configured. This describes the setup, not a compliance claim.

**Stored in Canada (Firestore, Montréal):** residents (name, preferred name), their life stories and caregiver safety notes (private documents with stricter access rules), user profiles, organizations, the music and movie libraries, and the administrator activity log.

**Processed in Canada (Cloud Functions, Montréal):** AI prompt building, YouTube search, and organization and account management.

**Leaves Canada:**
- **Anthropic (AI suggestions).** When someone opens Activity Ideas, Conversation Starters or Music & Movie Recs, the resident's life story answers and safety notes are sent to Anthropic's API in the US. Account ids and emails are not sent. Names are sent only if they appear in the answers themselves (e.g. preferred name, important people).
- **Firebase Authentication.** Account emails and passwords are handled by Google's global Auth service, which isn't tied to a region.
- **YouTube.** Staff search terms go to the YouTube Data API. When a video plays, the device loads it straight from YouTube's embedded player, so YouTube sees the device's connection and which video it played (no resident information).
- **Logs.** Cloud Functions logs (errors, with provider details truncated; no resident names) go to Google Cloud Logging's default storage location, which hasn't been set to Canada.

**Not yet verified:** Anthropic's data-retention settings for this account, the Cloud Logging region, and whether the embedded player's external links (e.g. "Watch on YouTube") can take a resident out of the app on a real device.

## Repository layout

This repo holds two projects:

| Folder | What's in it |
|---|---|
| `app/` | The Expo / React Native app, the web portal (`app/web/`), Cloud Functions (`app/functions/`), Firestore and Storage rules, and the Firebase config |
| `ml/` | The machine-learning work (Python): data generation, labelling and notebooks |

Run every app command below from `app/`.

## Development

### Prerequisites

- **Node.js 22** (the Cloud Functions runtime is Node 22; the app works with 22+)
- **Expo** — no global install needed, everything runs through `npx expo`
- **Firebase CLI** — `npm install -g firebase-tools`, then `firebase login`
- **Google Cloud CLI (`gcloud`)** — for Cloud Run permissions after deploying functions, and `gcloud auth application-default login` for the admin scripts in `app/scripts/`
- **Java (JDK 11 or newer)** — required by the Firestore emulator. On Windows, install e.g. [Eclipse Temurin](https://adoptium.net/) and check with `java -version`.

### Local setup (Windows)

```bash
git clone https://github.com/natashamykytiuk-bit/Welicare.git
cd Welicare/app
npm install
cd functions && npm install && cd ..
```

Git Bash or PowerShell both work for the commands below. Run them from the `app/` folder.

### Running the app

```bash
npx expo start
```

Then press `w` for web, or scan the QR code with Expo Go. By default the app talks to the live `welicare` Firebase project.

To develop against the local emulators instead (no live data involved), start them with `npm run emulators`, then start Expo with the switch on:

```powershell
$env:EXPO_PUBLIC_USE_EMULATORS=1; npx expo start
```

`127.0.0.1` works for web and the iOS simulator. For the Android emulator also set `$env:EXPO_PUBLIC_EMULATOR_HOST="10.0.2.2"`, and for a real phone set it to this computer's LAN address. AI suggestions and YouTube search don't work against the emulators, because the API keys only exist in the live project.

### Admin scripts

The scripts in `app/scripts/` (migrations, seeding) never assume a project; name it every time, e.g. `node scripts/migrateUsernames.js --project welicare`. Migrations are dry runs unless given `--apply`.

### Checks

| Command | What it does |
|---|---|
| `npm run lint` | ESLint (Expo's rules + React hooks rules) |
| `npm run lint:fix` | Auto-fix what ESLint safely can |
| `npm run format` | Format everything with Prettier |
| `npm run typecheck` | JSDoc type checking (`tsc --noEmit`) on files marked `// @ts-check`; shared types live in `types/models.js` |
| `npm test` | Jest tests for the app (Firebase is mocked — see `tests/mocks/firebase.js`) |
| `npm run test:watch` | Jest in watch mode |
| `npm run test:rules` | Firestore security-rules tests against the local emulator |
| `npm run emulators` | Starts the Auth, Firestore and Functions emulators |

The emulator scripts always use the project ID `demo-welicare`. Firebase treats `demo-` projects as local-only, so the emulators can never read or write production data.

The web portal has its own checks. Run them from the `app/web/` folder:

| Command | What it does |
|---|---|
| `npm run lint` | ESLint for the web portal (TypeScript + React hooks rules) |
| `npm run build` | Type-checks (`tsc --noEmit`) and builds the web portal |
| `npm test` | Vitest tests for the web portal |

### ML project (`ml/`)

Needs Python 3. From `ml/`:

```bash
pip install -r requirements.txt
python src/generate_data.py --provider claude --n-profiles 50
python src/peek.py 20 --mode subtly_bad
python src/to_labelstudio.py
```

API keys go in `ml/.env` (gitignored): `ANTHROPIC_API_KEY`, plus `OPENAI_API_KEY` and `OPENAI_MODEL` for the OpenAI provider. Generated data stays in `ml/data/` and is not committed.

### Deploying

From `app/`:

```bash
firebase deploy --only firestore:rules
firebase deploy --only functions
```

After a functions deploy, `firebase.json`'s `postdeploy` step runs `gcloud run services add-iam-policy-binding … --member=allUsers --role=roles/run.invoker` for each callable function, so the app is allowed to call it (each function still rejects callers who aren't signed in). If app features that use Cloud Functions stop working after a deploy, check that step ran, and add any new function to that list.

### Secrets

API keys for Anthropic and YouTube are stored in **Google Cloud Secret Manager** and read by the Cloud Functions at runtime (`defineSecret` in `app/functions/ai.js` and `app/functions/youtube.js`). They are never committed to the repo or shipped in the app. The Firebase web config in `app/firebaseConfig.js` is not a secret — it identifies the project, and access is controlled by Firebase Auth and `app/firestore.rules`.

## License

Copyright © 2026 Natasha Mykytiuk. All rights reserved. The code is public to view for portfolio purposes, but is not licensed for use, copying, or distribution — see [LICENSE](LICENSE).
