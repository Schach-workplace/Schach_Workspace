# How the app was before the first change

Date: 24 December 2026. Commit: `32d358ea` (app code still the same as on `main` at the start of the branch). Computer: Windows 11, Node 24.19, 32 GB memory. Checked in a clean copy of the commit, so no new code was in it.

| Check | Result | Time |
|---|---|---|
| `npm run typecheck` | passed, 0 errors | 378 s |
| `npm run lint` | passed, 0 errors, 119 warnings | 782 s |
| `npm test` | 204 test files. First run: 192 passed, 6 failed, 6 did not start. All 12 passed in a second run with 8 workers (133 tests) | 433 s, then 79 s |
| `npm run check:store` | **failed**: "Provide GOOGLE_SERVICES_JSON to check Android notification configuration." The Google file is not on this computer. Not caused by the redesign | 15 s |
| `npm run export` | not run on the old app. On the new app at the end of M4 (commit 5fdaad75) it passed: Android and iPhone, 13 MB each | 436 s |

**Why the first test run was red:** the computer had only 1.8 GB of free memory. 13 of the 15 failed tests were timeouts of 5 seconds, and 6 test files could not start. With enough memory all are green. From now on the tests run with 8 workers at most.

**Packages:** `npm ci` wrote nothing more after 8 minutes and had not ended after 40 minutes, so it was stopped. The packages were copied from the main checkout instead. Its package-lock.json has the same content, and all 1,213 packages have the same version and checksum.
