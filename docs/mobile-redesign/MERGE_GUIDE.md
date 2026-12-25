# Bring the new app to the test server

The branch `mobile-redesign` holds the new app, its new server parts and the tests. On 25 December 2026 the branch `test` had nothing newer, so the merge has no conflicts.

## 1. Merge

1. Open the branch `mobile-redesign` on GitHub and wait until all its checks are green.
2. Make a pull request into `test`, and merge it.

Pushing or merging does not change a server. The server changes only when you deploy it.

## 2. Before you deploy the test server

| Step | Why |
|---|---|
| Make a backup of the database | The steps below change it. Going back deletes the new data |
| Run `backend/cmd/migrate` | 13 new database steps, 115 to 127. They only add things and delete nothing |
| Set `PEOPLE_CREDENTIAL_RETRY_ACTIVE_KEY_ID` and `PEOPLE_CREDENTIAL_RETRY_KEYS_JSON` | Without them nobody can be added with a new account. See `.env.example` and `docs/PEOPLE_ADMINISTRATION.md` |
| Use the image part "intelligence" of the `Dockerfile` | Only it has the program `prlimit`, and voice notes to text need that |
| Do not use the demo people with their known password on a server that others can reach | Everybody can read that password in the repository |

What the test server had on 25 December 2026 (read-only check):

| Part | State | What it means |
|---|---|---|
| Database | Step 114 | Fits: the 13 new steps follow it |
| Calls (`LIVEKIT_API_KEY`) | Empty | **No calls and no meetings until LiveKit runs there.** See `deploy/compose.livekit.yaml` |
| Email (`SMTP_HOST`) | Empty | No invitations, no codes and no forgotten passwords by email |
| Keys for new accounts | Missing | See the table above |
| `prlimit` | Missing | See the table above |
| Disk | 22 GB free of 199 GB | Enough for one update. Look again before each new image |

Then deploy the server as always, and open `/api/health`.

## 3. The app for the phones

- The address of the server is fixed inside each app build. So the phones need a build for the address of the test server. It must begin with `https://`.
- The test server is `https://test.work.schachengineers.com`. The address without `test.` is the live server: a test build refuses it.
- The build `staging` is made for this. It is called `com.schachengineers.workspace.staging` and stays beside the real app.
- Never use the build `preview` for tests. It talks to the real server.
- Alerts while the app is closed need the file `google-services.json` for this app. Without it everything else works.

## 4. Test by hand

- Use two or three phones with different people: a founder, a head of a department and a member.
- Start with what one phone cannot show: calls, group calls, a chat between two people, approving an expense, a review of a task.
- Write each problem down with the page, what you did, what you expected and what came. A picture helps.
- What the automatic tests found is in `PHONE_TEST_FINDINGS.md`.
