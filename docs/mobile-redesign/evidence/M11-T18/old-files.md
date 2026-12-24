# M11-T18: the old people and rules files

Found by a text search over `mobile/src` and `mobile/.maestro` on 2026-12-24. Nothing was run and nothing was deleted.
All paths without a folder are in `mobile/src/`, all new paths are in `mobile/src/features/`.

## In short

- No page of the app opens these files any more. `PeopleRoute.tsx` is only imported by an old test.
- 14 files and 4 old tests can go together, after the new tests, the pictures (T18.3) and the E2E flows (T18.4) are good.
- 5 files and 1 old test must stay for now, because other old files still use them.
- Accept and decline of an own invitation is out of `Invitations.tsx` already: `auth/useMyInvitations.ts`. The new Inbox
  and the page without a company use it. Nothing had to move to `invitationRules.ts`.

## Can go now, all together

They only import each other.

| Old file | Still imported by | Functions | New place |
|---|---|---|---|
| `PeopleRoute.tsx` | `PeopleBulkImport.test` | Checks session and company, starts a page new after another access | `people/PeopleGate.tsx`, `people/add/LeaderPage.tsx` and the routes |
| `PeopleScreen.tsx` | `PeopleRoute`, `PeopleFlows.test` | List, search, filters, menus; page of a person | `people/PeopleListScreen.tsx`, `usePeopleList.ts`, `PeopleMenuSheet.tsx`, `PeopleFiltersSheet.tsx`, `PersonScreen.tsx` |
| `PeopleOnboarding.tsx` | `PeopleRoute`, `PeopleFlows.test` | Add a person in four steps | `people/add/AddPersonScreen.tsx`, `useAddPerson.ts` |
| `PeopleBulkImport.tsx` | `PeopleRoute` | Add many people from files, share an empty CSV file | `people/bulk/BulkImportScreen.tsx`, `useBulkImport.ts` |
| `PeoplePresetEditor.tsx` | `PeopleRoute`, `PeopleFlows.test` | Make, change and archive a preset | `people/presets/PresetsScreen.tsx`, `usePresets.ts` |
| `AccessReview.tsx` | `PeopleRoute`, `PeopleFlows.test` | Review of the access, earlier reviews | `people/review/AccessReviewScreen.tsx`, `ReviewDetails.tsx`, `useAccessReview.ts` |
| `DepartureHandover.tsx` | `PeopleRoute`, `PeopleScreen`, `PeopleFlows.test` | Hand over the work and end the access; stop the access at once | `people/leave/DepartureScreen.tsx`, `useDeparture.ts`, `useStopAccess.ts` |
| `GlobalAccountOffboarding.tsx` | `DepartureHandover`, its test | Platform admin closes an account | `people/leave/CloseAccountPart.tsx`, `useCloseAccount.ts` |
| `PeopleMembershipEditor.tsx` | `PeopleScreen`, `PeopleFlows.test` | Change role, department, manager, hours and sign-in email; bring a person back | `people/access/PersonAccessScreen.tsx`, `usePersonAccess.ts` |
| `EmployeePasswordReset.tsx` | `PeopleScreen`, `PeopleFlows.test` | Send a password link | `people/access/PersonAccessScreen.tsx`, `usePasswordLink` in `usePersonAccess.ts` |
| `PeopleOrganization.tsx` | `PeopleScreen`, `PeopleFlows.test` | Departments, reporting lines, planned head | `people/departments/DepartmentsScreen.tsx`, `DepartmentSheet.tsx`, `useDepartments.ts` |
| `PeoplePage.tsx` | six files of this table | Frame of the old pages | `shell/PageFrame.tsx` |
| `ConnectPolicySheet.tsx` | `PeopleScreen`, its test | Rules for content, guests and holds, who can change them | `company/rules/ChatRulesScreen.tsx`, `useChatRules.ts`, `HoldSheet.tsx`, `RuleChoiceSheet.tsx` |
| `AuditExports.tsx` | `ConnectPolicySheet` | Ask for a file of the activity record, decide, share | `company/record/RecordExportsScreen.tsx`, `useRecordExports.ts` |

Old tests that go with them: `PeopleFlows.test.tsx`, `PeopleBulkImport.test.tsx`, `GlobalAccountOffboarding.test.tsx`,
`ConnectPolicySheet.test.tsx`.

## Must stay for now

| Old file | Used by, outside the list | Functions | New place | Can go when |
|---|---|---|---|---|
| `Invitations.tsx` | `AttentionInbox.tsx` | Own invitations, page without a company, invite by email | `inbox/InvitationSheet.tsx`, `auth/NoCompanyScreen.tsx`, `people/invite/InvitePersonScreen.tsx` with `useInvitations.ts` | `AttentionInbox.tsx` is gone (M5-T02). Only its own test imports that file now |
| `PeopleControls.tsx` | `Invitations.tsx` | Old field, choice, access fields, words about signing out, "discard the request" | `people/access/MembershipFields.tsx`, `people/add/AccessFields.tsx` and the parts of `mobile/src/ui` | `Invitations.tsx` is gone |
| `PeopleProjection.tsx` | `PeopleControls.tsx` | Hides names while the access is checked | `people/access/usePeopleContext.ts` (`shown`) | `PeopleControls.tsx` is gone |
| `RetentionEditor.tsx` | `RetentionNotice.tsx`, `chat/details/KeptFor.tsx` | Change how long content stays | Company: `company/rules/KeepContentSheet.tsx`, `retentionReview.ts`. **One chat: no new place** | Chat has its own new sheet (M7-T21) |
| `AdminControls.tsx` | `RetentionEditor`, `RoomAutomations`, `VoiceRoomManager`, `WebinarManager` | Old field, choice and error; `useAdminAction` | `useAdminAction.ts` and the parts of `mobile/src/ui` | Those four are gone (M7-T21, M8-T17, M9-T16) |

`Invitations.test.tsx` stays as long as `Invitations.tsx`.

`mobile/.maestro/connect-policy.yaml` opens the new pages already, as a short smoke test. `company/chat-rules.yaml` and
`company/activity-record.yaml` have all its steps, so it can go. `mobile/.maestro/README.md` still names it (line 13).

## Functions without a new place

1. **How long content stays in one chat.** `KeptFor.tsx` still opens the old `RetentionEditor`.
2. **Check of a new person:** priority, estimated hours, status and tags of the first tasks are not shown any more. Nor
   are the versions of the template and the project.
3. **Finished access review:** what happened to each person (`accessOutcome`) and the state of the handover
   (`handoverStatus`) are not shown. The page shows only the decision, for a leaving person with the words "Access stays
   until the work is handed over".
4. **End a hold:** the question does not say which hold it is. The old one gave the kind, the chat, the date and the
   reference.
5. **Rules for content:** the page does not say if a number comes from the company or is the default.
6. **Change access:** "Load current membership" was always there. Now "Load again" comes only after a conflict.

Points 2 to 6 are small. The owner or the main agent decides if they come back.

One thing works differently on purpose: when the server is away (503), the new list of record requests stays on the page
with a notice. The old one went away. After a refusal (403, 404) both drop it.

## Old test cases and their new place

| Old case | New test |
|---|---|
| Department with its version, planned head, explicit replacement | `useDepartments.test.ts` (was there) |
| Reports of members and invited people, typed or only opened | `useDepartments.test.ts` (new) |
| Search by employee ID, no double invitation | `usePeopleList.test.ts` (new) |
| Invitations fail, filters are cleared | `usePeopleList.test.ts`, `PeopleListScreen.test.tsx` (was there) |
| Leader role is lost while a menu is open | `PeopleListScreen.test.tsx` (new) |
| Sign-in email needs the own password; not for an admin or yourself | `usePersonAccess.test.ts` (was there) |
| Company changes during the question for the password link | `usePersonAccess.test.ts` (new) |
| Access refused or server away while somebody types | `usePersonAccess`, `useAddPerson`, `usePresets`, `useAccessReview`, `useDeparture` tests (new) |
| Hours a week: complete numbers only | the same tests without `useDeparture`, and `InvitePersonScreen.test.tsx` (new) |
| Lost answer, password cleared, lists fail after saving | `useAddPerson.test.ts` (extended) |
| Real server check with every step | `AddPersonScreen.test.tsx` (new) |
| Field, words and cursor stay while the access is read | `AddPersonScreen.test.tsx`, `AccessReviewScreen.test.tsx`, `DepartureScreen.test.tsx` (new) |
| Corrected request, exact repeat, old answer too late | `people/add/onboardingRequests.test.ts` (new file) |
| Review with hidden people | `useAccessReview.test.ts` (was there) |
| Handover is still open | `AccessReviewScreen.test.tsx` (new) |
| Blocked departure, access can still be stopped | `useDeparture.test.ts`, `DepartureScreen.test.tsx` (extended) |
| Close an account | `useDeparture.test.ts` (extended) |
| Import: window of the phone, same key, only leaders | `useBulkImport.test.ts` (new) |
| Import: the words about IDs and replaced links | `BulkImportScreen.test.tsx` (was there) |
| Own invitations: retry, accept | `auth/useMyInvitations.test.tsx` (was there) |
| Rules without rights, guests, holds | `ChatRulesScreen.test.tsx`, `useChatRules.test.ts` (was there) |
| Hold in a private chat shows no name and no reason | `ChatRulesScreen.test.tsx` (new) |
| Record requests: dates, same key, share, decisions | `useRecordExports.test.ts`, `RecordExportsScreen.test.tsx` (was there) |
| Record requests: typed, server away | `useRecordExports.test.ts` (new) |

Not moved: **two people with one name in the old `PersonPicker.tsx` and `ProjectTeamPicker`.** The new picker has this
case in `mobile/src/ui/fields.test.tsx`. The old picker lives until M12-T01. Nothing was found that tests this case there
once `PeopleFlows.test.tsx` is gone.
