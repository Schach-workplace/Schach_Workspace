# Release the mobile app: Google Play and App Store

The website and the server update themselves after a merge into `main` ([PRODUCTION_RELEASE.md](PRODUCTION_RELEASE.md)). The app goes out with the flow **Mobile release** (`.github/workflows/mobile-release.yml`).

## Every release

1. Merge into `main`. Wait until CI is green and the live server has the new version.
2. GitHub > **Actions** > **Mobile release** > **Run workflow**. Branch `main`, step **testers**, and write what is new.
3. Press **Review deployments** > **mobile-release** > **Approve**. Both apps are built and go to the testers.
4. Use the app from the test on real phones for a day or two. Call each other.
5. Run it again with the step **everybody** and approve it. Nothing is built again: people get exactly the version that was tested. Apple and Google can review it first.

**Before each new public version** raise `version` in `mobile/app.config.ts` and `APP_VERSION` in `mobile/src/clientInfo.ts` (for example 1.0.1). Apple refuses the same number twice. The build number (1001, 1002, ...) comes by itself.

A bad app stays on a phone until the person updates. So send a repair as a new version; an old version cannot be sent again.

## What protects it

- It sends only from `main`, and only when CI is green for that version.
- Every job with keys waits for an approval. The keys are in the GitHub environment `mobile-release`, which only `main` can use.
- The Android app is built without the signing key. The key is used afterwards, where no package of the app runs.
- A push that changes the flow builds both apps without keys and sends nothing.

## Set up once

### Google Play

1. Company account with a D-U-N-S number, and the app made in Play Console.
2. **The first file goes up by hand.** Google does not take the first one from a program. Use our present key for it (`4-UPLOAD-STEPS.md` of the store papers).
3. Upload key: run `scripts\mobile-release\make-upload-key.ps1`. Then Play Console > App integrity > App signing > **Request upload key reset**, and give file 1. Google tells you the day from which it counts.
4. Google Cloud > a project > turn on **Google Play Android Developer API** > IAM > Service accounts > create one, no roles > Keys > JSON.
5. Play Console > Users and permissions > invite the email of the service account > only this app > **Release to production** and **Release apps to testing tracks**. It can take a day until it works.

### Apple

1. Apple Developer Program as a company (the same D-U-N-S number, a yearly fee).
2. App Store Connect > Apps > new app: bundle ID `com.schachengineers.workspace`. Fill in the store page, the privacy answers and the access for the reviewers by hand.
3. App Store Connect > Users and Access > Integrations > App Store Connect API > a **team key** with the role **Admin** (Apple lets only an Admin key sign for the store). Download the `.p8` file; that works one time only.
4. TestFlight > a group of internal testers, with automatic distribution.

### GitHub

Settings > Environments > **mobile-release** > Environment secrets:

| Secret | What to paste |
|---|---|
| `PLAY_SERVICE_ACCOUNT_JSON` | the whole JSON file of the service account |
| `ANDROID_UPLOAD_KEY_BASE64` | file 2 of `make-upload-key.ps1` |
| `ANDROID_UPLOAD_KEY_PASSWORD` | file 3 of `make-upload-key.ps1` |
| `APPLE_TEAM_ID` | 10 letters and numbers, Apple Developer > Membership |
| `APPLE_API_KEY_ID` | the ID next to the key |
| `APPLE_API_ISSUER_ID` | the ID above the list of keys |
| `APPLE_API_KEY_P8` | the whole text of the `.p8` file |

Settings > Secrets and variables > Actions > Repository secrets:

| Secret | What to paste |
|---|---|
| `GOOGLE_SERVICES_JSON` | the whole Firebase file `google-services.json` |

**Never** write a key into the code, a chat or an email: this repository is public.

## When it stops

| Words | What to do |
|---|---|
| CI is not green for this version of main | Wait, or repair CI, then run it again |
| The app was never public, so Google took only a draft | Play Console > Testing > finish the draft once by hand |
| Version ... is already at Apple | Raise the version in the code and send it to the testers first |
| Google refused the key of the service account | The JSON is wrong or was deleted; make a new key |
| Version code ... has already been used | Run the flow again from the start, not "Re-run": each new run has a new number |
