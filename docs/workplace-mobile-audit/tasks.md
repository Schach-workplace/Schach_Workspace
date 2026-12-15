# Milestones, work packages and dependencies

[Plan and scope](../workplace-mobile-feature-parity-uiux-revamp-plan.md) · Snapshot b027dac · 15 December 2026 IST

Use the [second review](reverification.md) for field permissions and failure criteria in M05-T06, T07, T13 and T14. All work packages inherit the linked feature rows, [screen acceptance](screens.md), [API index](routes.md) and [test protocol](cases.md). A task is complete only after both subtasks, all mapped cases, website regression, authorization, accessibility and agreed budgets pass with evidence and reviewer acceptance. The subtasks are independently tracked. A module may need validation only where existing behavior satisfies the criteria. For cross-cutting work the module is the first representative fixture. Apply the same standard across the inventory. S is localized, M spans components, L crosses roles, native boundaries or services. Dependencies joined with commas are AND gates. M05-* means all M05 tasks.

## M01

### M01-T01 · Freeze scope and reproduce the baseline

Workspace · P1 · L · **In Progress** · Depends on —

- Scope — [GAP-009](parity.md#gap-009), [GAP-010](parity.md#gap-010), [GAP-011](parity.md#gap-011), [GAP-012](parity.md#gap-012), [GAP-013](parity.md#gap-013), [GAP-014](parity.md#gap-014)
- Full scope — [All 144 outcomes](parity.md), 264 API registrations, 53 screen entries, event and gate cases and the entire dependency matrix. The Workspace links above provide an example.
- Today — Counts and registration anchors reconcile. The standard website run failed. Named reviewers and runtime coverage remain open.
- Target and acceptance — Every address and disposition has an owner and no unexplained omission
- Technical entry — [frontend/src/App.tsx:784](../../frontend/src/App.tsx#L784) · [mobile/src/Workspace.tsx:301](../../mobile/src/Workspace.tsx#L301) · [R090](routes.md#r090) [R097](routes.md#r097) · [backend/platform/models.go:29](../../backend/platform/models.go#L29). Follow row links for remaining sources.
- Backend — Keep existing scoped contracts. Compare version and actor before applying. Follow API IDs on every linked row.
- Android — Android Back, 48 dp and TalkBack on /home. iOS — VoiceOver, adaptive sheets, safe areas and 48 pt on /home.
- Website — preserve #overview and repeat the corresponding role and stale-data path.
- Risk — An unmatched endpoint blocks signoff. Done requires the common gate above and [cases](cases.md#m01-t01) TC-M01-T01-001 through TC-M01-T01-002.
- M01-T01-ST01 · In Progress · Pinned b027dac. [Registration comparison](routes.md#m01-reconciliation) matched all 264. Await review of dispositions and regression evidence.
- M01-T01-ST02 · In Progress · Sponsor accepted provisional scope. Review hidden routes, policy decisions and all dispositions with named owners.

### M01-T02 · Capture representative hardware baselines

Identity · P0 · L · **Blocked** · Depends on M01-T01

- Scope — [GAP-001](parity.md#gap-001), [GAP-002](parity.md#gap-002), [GAP-003](parity.md#gap-003), [GAP-004](parity.md#gap-004), [GAP-005](parity.md#gap-005), [GAP-006](parity.md#gap-006), [GAP-007](parity.md#gap-007), [GAP-008](parity.md#gap-008)
- Full scope — [Reference screens](screens.md), authorized fixture roles, startup, accessibility and a provider trace per OS.
- Today — Moto authorized but undiscovered, no iOS target. [Local fixture checks](assurance.md#m01-test-environment) support preparation only.
- Target and acceptance — Both signed builds produce redacted baseline traces before redesign
- Technical entry — [frontend/src/App.tsx:227](../../frontend/src/App.tsx#L227) · [mobile/src/app/login.tsx:82](../../mobile/src/app/login.tsx#L82) · [R086](routes.md#r086) [R026](routes.md#r026) [R087](routes.md#r087) · [backend/platform/models.go:201](../../backend/platform/models.go#L201). Follow row links for remaining sources.
- Backend — Keep existing scoped contracts. Compare version and actor before applying. Follow API IDs on every linked row.
- Android — Android Back, 48 dp and TalkBack on /account. iOS — VoiceOver, adaptive sheets, safe areas and 48 pt on /account.
- Website — preserve #settings and repeat the corresponding role and stale-data path.
- Risk — Simulators can mask provider failures. Done requires the common gate above and [cases](cases.md#m01-t02) TC-M01-T02-001 through TC-M01-T02-002.
- M01-T02-ST01 · Blocked · Local two-company fixture available. Need dedicated staging, signed builds and approved provider sandboxes.
- M01-T02-ST02 · Blocked · Await eligible devices and separate delivery authorization. Capture cold start, large text and one push trace on each OS.

## M02

### M02-T01 · Fence session recovery and scoped reads

Workspace · P0 · L · **In Progress** · Depends on M01-T01

- Scope — [GAP-009](parity.md#gap-009), [GAP-010](parity.md#gap-010), [GAP-011](parity.md#gap-011), [GAP-012](parity.md#gap-012), [GAP-013](parity.md#gap-013), [GAP-014](parity.md#gap-014)
- Implementation evidence — Cancel superseded scoped refreshes, reject late results, clear prior company views on role change and sign out locally before server acknowledgement. Role and new-session regressions are in Workspace and client tests.
- Today — Parallel refresh and company changes can invalidate reads
- Target and acceptance — No stale rows, duplicate writes or restored signed-out session
- Technical entry — [frontend/src/App.tsx:784](../../frontend/src/App.tsx#L784) · [mobile/src/Workspace.tsx:301](../../mobile/src/Workspace.tsx#L301) · [R090](routes.md#r090) [R097](routes.md#r097) · [backend/platform/models.go:29](../../backend/platform/models.go#L29). Follow row links for remaining sources.
- Backend — Keep existing scoped contracts. Compare version and actor before applying. Follow API IDs on every linked row.
- Android — Android Back, 48 dp and TalkBack on /home. iOS — VoiceOver, adaptive sheets, safe areas and 48 pt on /home.
- Website — preserve #overview and repeat the corresponding role and stale-data path.
- Risk — Over-clearing loses drafts. Done requires the common gate above and [cases](cases.md#m02-t01) TC-M02-T01-001 through TC-M02-T01-002.
- M02-T01-ST01 · In Progress · Key repositories by origin, user, company, epoch and query with cancellation.
- M02-T01-ST02 · Not Started · Exercise offline logout, delayed A response during switch to B and role downgrade.

### M02-T02 · Define additive API and file contracts

Expenses · P0 · L · **In Progress** · Depends on M01-T01

- Scope — [GAP-068](parity.md#gap-068), [GAP-069](parity.md#gap-069), [GAP-070](parity.md#gap-070), [GAP-071](parity.md#gap-071), [GAP-072](parity.md#gap-072), [GAP-073](parity.md#gap-073), [GAP-074](parity.md#gap-074), [GAP-075](parity.md#gap-075), [GAP-144](parity.md#gap-144)
- Implementation evidence — Capture upload origin and bearer before loading the transfer adapter. Exit cancelled transfers before sending and preserve the current request shapes. Old-client replay and signed interruption scenarios remain open.
- Today — Mixed pagination, evidence and retry conventions
- Target and acceptance — Only valid authorized artifacts open and only one write survives
- Technical entry — [frontend/src/pages/Finance.tsx:268](../../frontend/src/pages/Finance.tsx#L268) · [mobile/src/FinanceScreen.tsx:56](../../mobile/src/FinanceScreen.tsx#L56) · [R103](routes.md#r103) [R104](routes.md#r104) · [backend/platform/finance_models.go:30](../../backend/platform/finance_models.go#L30). Follow row links for remaining sources.
- Backend — Keep existing scoped contracts. Compare version and actor before applying. Follow API IDs on every linked row.
- Android — Android Back, 48 dp and TalkBack on /finance. iOS — VoiceOver, adaptive sheets, safe areas and 48 pt on /finance.
- Website — preserve #finance and repeat the corresponding role and stale-data path.
- Risk — Schema drift strands older clients. Done requires the common gate above and [cases](cases.md#m02-t02) TC-M02-T02-001 through TC-M02-T02-002.
- M02-T02-ST01 · In Progress · Freeze fixture schemas, versions, media errors and immutable attempts.
- M02-T02-ST02 · Not Started · Replay an interrupted upload and an expired export using current and previous client.

## M03

### M03-T01 · Unify Gluestack tokens and controls

Workspace · P1 · L · **Not Started** · Depends on M02-T01,M01-T02

- Scope — [GAP-009](parity.md#gap-009), [GAP-010](parity.md#gap-010), [GAP-011](parity.md#gap-011), [GAP-012](parity.md#gap-012), [GAP-013](parity.md#gap-013), [GAP-014](parity.md#gap-014)
- Today — Typography and interaction vary by surface
- Target and acceptance — Actions remain reachable without clipped values or unexpected horizontal overflow
- Technical entry — [frontend/src/App.tsx:784](../../frontend/src/App.tsx#L784) · [mobile/src/Workspace.tsx:301](../../mobile/src/Workspace.tsx#L301) · [R090](routes.md#r090) [R097](routes.md#r097) · [backend/platform/models.go:29](../../backend/platform/models.go#L29). Follow row links for remaining sources.
- Backend — Keep existing scoped contracts. Compare version and actor before applying. Follow API IDs on every linked row.
- Android — Android Back, 48 dp and TalkBack on /home. iOS — VoiceOver, adaptive sheets, safe areas and 48 pt on /home.
- Website — preserve #overview and repeat the corresponding role and stale-data path.
- Risk — Fixed heights clip translations. Done requires the common gate above and [cases](cases.md#m03-t01) TC-M03-T01-001 through TC-M03-T01-002.
- M03-T01-ST01 · Not Started · Map semantic tokens and shared field, row, badge and toolbar recipes.
- M03-T01-ST02 · Not Started · Render the state gallery at 320 and 768 with maximum text.

### M03-T02 · Standardize sheets and feedback

Tasks · P1 · L · **Not Started** · Depends on M03-T01

- Scope — [GAP-031](parity.md#gap-031), [GAP-032](parity.md#gap-032), [GAP-033](parity.md#gap-033), [GAP-034](parity.md#gap-034), [GAP-035](parity.md#gap-035), [GAP-036](parity.md#gap-036), [GAP-037](parity.md#gap-037), [GAP-038](parity.md#gap-038), [GAP-039](parity.md#gap-039), [GAP-040](parity.md#gap-040), [GAP-041](parity.md#gap-041), [GAP-042](parity.md#gap-042), [GAP-043](parity.md#gap-043), [GAP-044](parity.md#gap-044), [GAP-134](parity.md#gap-134), [GAP-135](parity.md#gap-135), [GAP-136](parity.md#gap-136), [GAP-137](parity.md#gap-137)
- Today — Sheet focus and short notices need validation
- Target and acceptance — Focus returns to trigger and important feedback remains available
- Technical entry — [frontend/src/pages/Tasks.tsx:365](../../frontend/src/pages/Tasks.tsx#L365) · [mobile/src/WorkScreen.tsx:380](../../mobile/src/WorkScreen.tsx#L380) · [R098](routes.md#r098) · [backend/platform/models.go:90](../../backend/platform/models.go#L90). Follow row links for remaining sources.
- Backend — Keep existing scoped contracts. Compare version and actor before applying. Follow API IDs on every linked row.
- Android — Android Back, 48 dp and TalkBack on /work. iOS — VoiceOver, adaptive sheets, safe areas and 48 pt on /work.
- Website — preserve #tasks and repeat the corresponding role and stale-data path.
- Risk — Nested sheets can strand focus. Done requires the common gate above and [cases](cases.md#m03-t02) TC-M03-T02-001 through TC-M03-T02-002.
- M03-T02-ST01 · Not Started · Wire labelled dialog, focus restoration, first error and persistent retry.
- M03-T02-ST02 · Not Started · Submit invalid input with keyboard open and dismiss via native Back or escape.

## M04

### M04-T01 · Join role landing and global navigation

Workspace · P1 · L · **In Progress** · Depends on M03-T01,M03-T02

- Implementation evidence — Home offers the signed-in role a next action drawn from already authorized work. Inbox remains available when there is no assigned action. Verify the priority and announcements for each role on both platforms.
- Scope — [GAP-009](parity.md#gap-009), [GAP-010](parity.md#gap-010), [GAP-011](parity.md#gap-011), [GAP-012](parity.md#gap-012), [GAP-013](parity.md#gap-013), [GAP-014](parity.md#gap-014)
- Today — Primary and secondary destinations repeat
- Target and acceptance — One valid Back path per destination with company context preserved
- Technical entry — [frontend/src/App.tsx:784](../../frontend/src/App.tsx#L784) · [mobile/src/Workspace.tsx:301](../../mobile/src/Workspace.tsx#L301) · [R090](routes.md#r090) [R097](routes.md#r097) · [backend/platform/models.go:29](../../backend/platform/models.go#L29). Follow row links for remaining sources.
- Backend — Keep existing scoped contracts. Compare version and actor before applying. Follow API IDs on every linked row.
- Android — Android Back, 48 dp and TalkBack on /home. iOS — VoiceOver, adaptive sheets, safe areas and 48 pt on /home.
- Website — preserve #overview and repeat the corresponding role and stale-data path.
- Risk — Changing route names breaks links. Done requires the common gate above and [cases](cases.md#m04-t01) TC-M04-T01-001 through TC-M04-T01-002.
- M04-T01-ST01 · In Progress · Apply screen plan to shell, switcher, header and More.
- M04-T01-ST02 · Not Started · Exercise every existing route from role home and a cold link.

### M04-T02 · Make account recovery and search discoverable

Identity · P1 · L · **In Progress** · Depends on M04-T01,M02-T02

- Scope — [GAP-001](parity.md#gap-001), [GAP-002](parity.md#gap-002), [GAP-003](parity.md#gap-003), [GAP-004](parity.md#gap-004), [GAP-005](parity.md#gap-005), [GAP-006](parity.md#gap-006), [GAP-007](parity.md#gap-007), [GAP-008](parity.md#gap-008)
- Implementation evidence — Global task search opens from the company header and uses the current authorized task projection. The search sheet clears when the company, account or access basis changes.
- Today — Manual recovery and scattered search
- Target and acceptance — No credentials retained in links and search returns authorized results only
- Technical entry — [frontend/src/App.tsx:227](../../frontend/src/App.tsx#L227) · [mobile/src/app/login.tsx:82](../../mobile/src/app/login.tsx#L82) · [R086](routes.md#r086) [R026](routes.md#r026) [R087](routes.md#r087) · [backend/platform/models.go:201](../../backend/platform/models.go#L201). Follow row links for remaining sources.
- Backend — Keep existing scoped contracts. Compare version and actor before applying. Follow API IDs on every linked row.
- Android — Android Back, 48 dp and TalkBack on /account. iOS — VoiceOver, adaptive sheets, safe areas and 48 pt on /account.
- Website — preserve #settings and repeat the corresponding role and stale-data path.
- Risk — First-page filtering hides work. Done requires the common gate above and [cases](cases.md#m04-t02) TC-M04-T02-001 through TC-M04-T02-002.
- M04-T02-ST01 · In Progress · Expose account entry and scoped global task lookup with offline states.
- M04-T02-ST02 · Not Started · Recover access then search a second page and follow the result.

## M05

### M05-T01 · Secure sign-in and recovery

Identity · P0 · L · **In Progress** · Depends on M04-T02

- Scope — [GAP-001](parity.md#gap-001), [GAP-002](parity.md#gap-002), [GAP-003](parity.md#gap-003), [GAP-004](parity.md#gap-004), [GAP-005](parity.md#gap-005), [GAP-006](parity.md#gap-006), [GAP-007](parity.md#gap-007), [GAP-008](parity.md#gap-008)
- Implementation evidence — Read authenticator status and require credentials and a confirmation to disable MFA. Expected invalid-code responses keep the current session.
- Today — Mobile confirmation needs a pasted link. Offer a verified link and keep manual entry Setup and confirm exist without the website status and disable actions. Add both with explicit confirmation Local logout can win a five-second timeout before server acknowledgement. Separate local success from remote session status
- Target and acceptance — All listed outcomes in Identity match their row expectations and the negative cases leave no unauthorized change.
- Technical entry — [frontend/src/App.tsx:227](../../frontend/src/App.tsx#L227) · [mobile/src/app/login.tsx:82](../../mobile/src/app/login.tsx#L82) · [R086](routes.md#r086) [R026](routes.md#r026) [R087](routes.md#r087) · [backend/platform/models.go:201](../../backend/platform/models.go#L201). Follow row links for remaining sources.
- Backend — Keep existing scoped contracts. Compare version and actor before applying. Follow API IDs on every linked row.
- Android — Android Back, 48 dp and TalkBack on /account. iOS — VoiceOver, adaptive sheets, safe areas and 48 pt on /account.
- Website — preserve #settings and repeat the corresponding role and stale-data path.
- Risk — Incorrect SessionRecord scope, state or audience after handoff. Done requires the common gate above and [cases](cases.md#m05-t01) TC-M05-T01-001 through TC-M05-T01-016.
- M05-T01-ST01 · In Progress · Trace Sign in and restore through Logout and expiry with account holder. Apply the listed gap actions in /account and its children. Preserve working actions..
- M05-T01-ST02 · Not Started · Compare the SessionRecord projection with #settings after a retry, scope change and return through the detail route. Record a native reader trace..

### M05-T02 · Align role landing and navigation

Workspace · P0 · L · **In Progress** · Depends on M04-T02

- Scope — [GAP-009](parity.md#gap-009), [GAP-010](parity.md#gap-010), [GAP-011](parity.md#gap-011), [GAP-012](parity.md#gap-012), [GAP-013](parity.md#gap-013), [GAP-014](parity.md#gap-014)
- Implementation evidence — The company header now includes compact task search with a full-size labeled control. Role landing and navigation acceptance still need device evidence.
- Today — Three landing variants hide the shared day summary. Add a consistent next action strip Several summaries compete. Put exceptions above department and project health Web header searches tasks while mobile More indexes destinations and Work owns filters. Add a scoped task shortcut More repeats primary destinations. Group secondary routes by purpose
- Target and acceptance — All listed outcomes in Workspace match their row expectations and the negative cases leave no unauthorized change.
- Technical entry — [frontend/src/App.tsx:784](../../frontend/src/App.tsx#L784) · [mobile/src/Workspace.tsx:301](../../mobile/src/Workspace.tsx#L301) · [R090](routes.md#r090) [R097](routes.md#r097) · [backend/platform/models.go:29](../../backend/platform/models.go#L29). Follow row links for remaining sources.
- Backend — Keep existing scoped contracts. Compare version and actor before applying. Follow API IDs on every linked row.
- Android — Android Back, 48 dp and TalkBack on /home. iOS — VoiceOver, adaptive sheets, safe areas and 48 pt on /home.
- Website — preserve #overview and repeat the corresponding role and stale-data path.
- Risk — Incorrect Membership scope, state or audience after handoff. Done requires the common gate above and [cases](cases.md#m05-t02) TC-M05-T02-001 through TC-M05-T02-012.
- M05-T02-ST01 · In Progress · Trace Company switch through Navigation and history with active member. Apply the listed gap actions in /home and its children. Preserve working actions..
- M05-T02-ST02 · Not Started · Compare the Membership projection with #overview after a retry, scope change and return through the detail route. Record a native reader trace..

### M05-T03 · Separate company administration from personal settings

Company · P1 · M · **In Progress** · Depends on M04-T02

- Scope — [GAP-015](parity.md#gap-015), [GAP-016](parity.md#gap-016), [GAP-017](parity.md#gap-017)
- Today — The isolated website run verified creating and editing a company, distinct company and personal controls, logo upload and removal, and member UI scope. Native peers and automation remain unverified. [Browser evidence](gates.md#company-settings-website-follow-up)
- Target and acceptance — All listed outcomes in Company match their row expectations and the negative cases leave no unauthorized change.
- Technical entry — [frontend/src/components/EntityForm.tsx:73](../../frontend/src/components/EntityForm.tsx#L73) · [mobile/src/CompanySettingsScreen.tsx:42](../../mobile/src/CompanySettingsScreen.tsx#L42) · [R091](routes.md#r091) [R092](routes.md#r092) · [backend/platform/models.go:5](../../backend/platform/models.go#L5). Follow row links for remaining sources.
- Backend — Keep existing scoped contracts. Compare version and actor before applying. Follow API IDs on every linked row.
- Android — Android Back, 48 dp and TalkBack on /company-settings. iOS — VoiceOver, adaptive sheets, safe areas and 48 pt on /company-settings.
- Website — preserve #settings and repeat the corresponding role and stale-data path.
- Risk — Incorrect Company scope, state or audience after handoff. Done requires the common gate above and [cases](cases.md#m05-t03) TC-M05-T03-001 through TC-M05-T03-006.
- M05-T03-ST01 · In Progress · Trace Create and edit company through Automation run with founder or authorized admin. Apply the listed gap actions in /company-settings and its children. Preserve working actions.
- M05-T03-ST02 · Not Started · Compare the Company projection with #settings after a retry, scope change and return through the detail route. Record a native reader trace..

### M05-T04 · Make directory access and reporting lines explicit

Directory · P0 · L · **In Progress** · Depends on M04-T02

- Scope — [GAP-018](parity.md#gap-018), [GAP-019](parity.md#gap-019), [GAP-020](parity.md#gap-020), [GAP-021](parity.md#gap-021), [GAP-022](parity.md#gap-022), [GAP-023](parity.md#gap-023), [GAP-024](parity.md#gap-024)
- Implementation evidence — Filter directory by authorized department and membership status. Browse reporting lines and capacity, create departments and version-check department edits. Platform offboarding is pending.
- Today — Native text search lacks explicit department and active status filters. Add both beside scoped search Bulk department creation exists but no direct department write was found. Add single create and rename with head selection Membership editing exposes manager and hours without the web hierarchy view. Provide a scoped text tree and drill-in Company departure exists without the operator action. Approve a protected operator flow or an explicit exception
- Target and acceptance — All listed outcomes in Directory match their row expectations and the negative cases leave no unauthorized change.
- Technical entry — [frontend/src/pages/Organization.tsx:66](../../frontend/src/pages/Organization.tsx#L66) · [mobile/src/PeopleScreen.tsx:94](../../mobile/src/PeopleScreen.tsx#L94) · [R097](routes.md#r097) [R211](routes.md#r211) · [backend/platform/models.go:29](../../backend/platform/models.go#L29). Follow row links for remaining sources.
- Backend — Keep existing scoped contracts. Compare version and actor before applying. Follow API IDs on every linked row.
- Android — Android Back, 48 dp and TalkBack on /people. iOS — VoiceOver, adaptive sheets, safe areas and 48 pt on /people.
- Website — preserve #people and repeat the corresponding role and stale-data path.
- Risk — Incorrect Membership scope, state or audience after handoff. Done requires the common gate above and [cases](cases.md#m05-t04) TC-M05-T04-001 through TC-M05-T04-014.
- M05-T04-ST01 · In Progress · Trace Profiles and directory through Access review with leadership or scoped manager. Apply the listed gap actions in /people and its children. Preserve working actions..
- M05-T04-ST02 · Not Started · Compare the Membership projection with #people after a retry, scope change and return through the detail route. Record a native reader trace..

### M05-T05 · Finish invite and onboarding journeys

Onboarding · P0 · L · **In Progress** · Depends on M04-T02,M05-T04

- Scope — [GAP-025](parity.md#gap-025), [GAP-026](parity.md#gap-026), [GAP-027](parity.md#gap-027), [GAP-028](parity.md#gap-028), [GAP-029](parity.md#gap-029), [GAP-030](parity.md#gap-030)
- Implementation evidence — Signed-out invitation preview and account creation use the existing invitation APIs. The pasted link must match the configured Workspace origin. OS-verified links remain open.
- Today — Mobile lists signed-in invites without link preview and join. Add signed-out invite routing
- Target and acceptance — All listed outcomes in Onboarding match their row expectations and the negative cases leave no unauthorized change.
- Technical entry — [frontend/src/components/Invitations.tsx:131](../../frontend/src/components/Invitations.tsx#L131) · [mobile/src/Invitations.tsx:105](../../mobile/src/Invitations.tsx#L105) · [R069](routes.md#r069) [R070](routes.md#r070) [R071](routes.md#r071) [R072](routes.md#r072) · [backend/platform/invitations.go:20](../../backend/platform/invitations.go#L20). Follow row links for remaining sources.
- Backend — Keep existing scoped contracts. Compare version and actor before applying. Follow API IDs on every linked row.
- Android — Android Back, 48 dp and TalkBack on /people/onboard. iOS — VoiceOver, adaptive sheets, safe areas and 48 pt on /people/onboard.
- Website — preserve #people and repeat the corresponding role and stale-data path.
- Risk — Incorrect CompanyInvitation scope, state or audience after handoff. Done requires the common gate above and [cases](cases.md#m05-t05) TC-M05-T05-001 through TC-M05-T05-012.
- M05-T05-ST01 · In Progress · Trace Invite, resend and revoke through Bulk departments and employees with leadership and invitee. Apply the listed gap actions in /people/onboard and its children. Preserve working actions..
- M05-T05-ST02 · Not Started · Compare the CompanyInvitation projection with #people after a retry, scope change and return through the detail route. Record a native reader trace..

### M05-T06 · Restore task views and predictable task editing

Tasks · P0 · L · **In Progress** · Depends on M04-T02,M05-T04

- Scope — [GAP-031](parity.md#gap-031), [GAP-032](parity.md#gap-032), [GAP-033](parity.md#gap-033), [GAP-034](parity.md#gap-034), [GAP-035](parity.md#gap-035), [GAP-036](parity.md#gap-036), [GAP-037](parity.md#gap-037), [GAP-038](parity.md#gap-038), [GAP-039](parity.md#gap-039), [GAP-040](parity.md#gap-040), [GAP-041](parity.md#gap-041), [GAP-042](parity.md#gap-042), [GAP-043](parity.md#gap-043), [GAP-044](parity.md#gap-044), [GAP-134](parity.md#gap-134), [GAP-135](parity.md#gap-135), [GAP-136](parity.md#gap-136), [GAP-137](parity.md#gap-137)
- Implementation evidence — Share sorting rules with web. Add mobile status lanes and versioned moves plus detail controls for account owner, department, project, review, dependencies, collaborators, parent, checklist structure, repeat and tags. Use the reviewed schedule action from task details.
- Today — No equivalent sort selector in Work. Offer the same sort choices over complete scoped results No board layout in Work. Add status lanes with a Move menu and keyboard actions Long dependent fields need a short summary and first-error focus Creation, checklist ticks, template application and impact inspection exist. Add direct editing of relationships and checklist structure after creation, enforcing graph and role checks The task editor does not offer owner, department or project changes. Add scoped reassignment and clear incompatible choices Mobile exposes submission and decisions without editing the review policy. Add eligible reviewer selection and protect existing approval requirements Schedule review offers a separate path. Provide a direct date and time edit or equivalent prefilled flow with a change reason The create form includes tags and recurrence while the detail patch omits both. Enable authorized edits and preview the next occurrence
- Target and acceptance — All listed outcomes in Tasks match their row expectations and the negative cases leave no unauthorized change.
- Technical entry — [frontend/src/pages/Tasks.tsx:365](../../frontend/src/pages/Tasks.tsx#L365) · [mobile/src/WorkScreen.tsx:380](../../mobile/src/WorkScreen.tsx#L380) · [R098](routes.md#r098) · [backend/platform/models.go:90](../../backend/platform/models.go#L90). Follow row links for remaining sources.
- Backend — Keep existing scoped contracts. Compare version and actor before applying. Follow API IDs on every linked row.
- Android — Android Back, 48 dp and TalkBack on /work. iOS — VoiceOver, adaptive sheets, safe areas and 48 pt on /work.
- Website — preserve #tasks and repeat the corresponding role and stale-data path.
- Risk — Incorrect Task scope, state or audience after handoff. Done requires the common gate above and [cases](cases.md#m05-t06) TC-M05-T06-001 through TC-M05-T06-036.
- M05-T06-ST01 · In Progress · Trace Task filters and paging through Revise repeat rule and tags with owner or authorized editor. Apply the listed gap actions in /work and its children. Preserve working actions..
- M05-T06-ST02 · Not Started · Compare the Task projection with #tasks after a retry, scope change and return through the detail route. Record a native reader trace..

### M05-T07 · Align project discovery and accountability

Projects · P0 · L · **In Progress** · Depends on M04-T02,M05-T04,M05-T06

- Scope — [GAP-045](parity.md#gap-045), [GAP-046](parity.md#gap-046), [GAP-047](parity.md#gap-047), [GAP-048](parity.md#gap-048), [GAP-049](parity.md#gap-049), [GAP-138](parity.md#gap-138), [GAP-139](parity.md#gap-139)
- Implementation evidence — Filter by department, edit versioned project metadata and start tasks in the current project using its defaults. Show blocked and overdue counts when the loaded authorized list matches the summary size.
- Today — Mobile text searches department names without an exact department selector. Add an ID-based filter Mobile shows accepted and total work with task rows. Add website overdue and blocked counts to the authorized project summary Native project settings submit the original metadata alongside team and defaults. Expose editable project details with version checks Users can select a project from Work. Add a project detail action that passes the selected company and project to the composer
- Target and acceptance — All listed outcomes in Projects match their row expectations and the negative cases leave no unauthorized change.
- Technical entry — [frontend/src/pages/Projects.tsx:65](../../frontend/src/pages/Projects.tsx#L65) · [mobile/src/ExecutionControls.tsx:204](../../mobile/src/ExecutionControls.tsx#L204) · [R225](routes.md#r225) · [backend/platform/models.go:68](../../backend/platform/models.go#L68). Follow row links for remaining sources.
- Backend — Keep existing scoped contracts. Compare version and actor before applying. Follow API IDs on every linked row.
- Android — Android Back, 48 dp and TalkBack on /project-list. iOS — VoiceOver, adaptive sheets, safe areas and 48 pt on /project-list.
- Website — preserve #projects and repeat the corresponding role and stale-data path.
- Risk — Incorrect Project scope, state or audience after handoff. Done requires the common gate above and [cases](cases.md#m05-t07) TC-M05-T07-001 through TC-M05-T07-014.
- M05-T07-ST01 · In Progress · Trace Project directory and filter through Add a task from project details with project editor and member. Apply the listed gap actions in /project-list and its children. Preserve working actions..
- M05-T07-ST02 · Not Started · Compare the Project projection with #projects after a retry, scope change and return through the detail route. Record a native reader trace..

### M05-T08 · Connect agenda, capacity and schedule review

Planning · P0 · L · **In Progress** · Depends on M04-T02,M05-T06

- Scope — [GAP-050](parity.md#gap-050), [GAP-051](parity.md#gap-051), [GAP-052](parity.md#gap-052), [GAP-053](parity.md#gap-053), [GAP-054](parity.md#gap-054)
- Implementation evidence — Added month navigation, jump to date and a per-date deadline view while retaining the agenda and reviewed export.
- Today — Native interval agenda lacks web month selection. Add jump-to-date and month overview with agenda equivalent Give load bars a numeric equivalent and owner breakdown
- Target and acceptance — All listed outcomes in Planning match their row expectations and the negative cases leave no unauthorized change.
- Technical entry — [frontend/src/pages/CalendarWorkload.tsx:68](../../frontend/src/pages/CalendarWorkload.tsx#L68) · [mobile/src/DeadlineAgendaScreen.tsx:32](../../mobile/src/DeadlineAgendaScreen.tsx#L32) · [R126](routes.md#r126) · [backend/platform/task_schedule.go:39](../../backend/platform/task_schedule.go#L39). Follow row links for remaining sources.
- Backend — Keep existing scoped contracts. Compare version and actor before applying. Follow API IDs on every linked row.
- Android — Android Back, 48 dp and TalkBack on /calendar. iOS — VoiceOver, adaptive sheets, safe areas and 48 pt on /calendar.
- Website — preserve #calendar and repeat the corresponding role and stale-data path.
- Risk — Incorrect TaskScheduleProposal scope, state or audience after handoff. Done requires the common gate above and [cases](cases.md#m05-t08) TC-M05-T08-001 through TC-M05-T08-010.
- Accessibility evidence — Workload rows now announce recorded, zero or missing capacity alongside remaining hours and utilization. Android Calendar smoke passed month movement and Today. Native screen-reader and boundary cases remain open.
- M05-T08-ST01 · In Progress · Trace Calendar month and agenda through Review and apply schedule with lead or scoped planner. Apply the listed gap actions in /calendar and its children. Preserve working actions..
- M05-T08-ST02 · Not Started · Compare the TaskScheduleProposal projection with #calendar after a retry, scope change and return through the detail route. Record a native reader trace..

### M05-T09 · Unify team request triage

Requests · P0 · L · **In Progress** · Depends on M04-T02,M05-T06

- Implementation evidence — Scheduled requests expose the server-authorized task link and the commitment note. A request without a visible task keeps its timeline. Both clients follow the opt-in continuation for long request lists. Native requester and triage handoffs remain open.
- Scope — [GAP-055](parity.md#gap-055), [GAP-056](parity.md#gap-056), [GAP-057](parity.md#gap-057)
- Today — Both client paths are present in source. Cross-client state and failure handling remain unverified.
- Target and acceptance — All listed outcomes in Requests match their row expectations and the negative cases leave no unauthorized change.
- Technical entry — [frontend/src/pages/WorkRequests.tsx:183](../../frontend/src/pages/WorkRequests.tsx#L183) · [mobile/src/WorkRequestsScreen.tsx:72](../../mobile/src/WorkRequestsScreen.tsx#L72) · [R260](routes.md#r260) [R261](routes.md#r261) · [backend/platform/work_requests.go:19](../../backend/platform/work_requests.go#L19). Follow row links for remaining sources.
- Backend — Keep existing scoped contracts. Compare version and actor before applying. Follow API IDs on every linked row.
- Android — Android Back, 48 dp and TalkBack on /team-requests. iOS — VoiceOver, adaptive sheets, safe areas and 48 pt on /team-requests.
- Website — preserve #requests and repeat the corresponding role and stale-data path.
- Risk — Incorrect WorkRequest scope, state or audience after handoff. Done requires the common gate above and [cases](cases.md#m05-t09) TC-M05-T09-001 through TC-M05-T09-006.
- M05-T09-ST01 · In Progress · Trace Submit and track through Decline and withdraw with requester and receiving head. Apply the listed gap actions in /team-requests and its children. Preserve working actions..
- M05-T09-ST02 · Not Started · Compare the WorkRequest projection with #requests after a retry, scope change and return through the detail route. Record a native reader trace..

### M05-T10 · Clarify goals, measurement and reminders

Goals · P1 · M · **In Progress** · Depends on M04-T02

- Implementation evidence — Measurement history displays the active value, preserved correction history and comparable change. Native review, correction and reminder acceptance remains open.
- Scope — [GAP-058](parity.md#gap-058), [GAP-059](parity.md#gap-059), [GAP-060](parity.md#gap-060), [GAP-061](parity.md#gap-061)
- Today — Give the timeline a readable value change summary
- Target and acceptance — All listed outcomes in Goals match their row expectations and the negative cases leave no unauthorized change.
- Technical entry — [frontend/src/components/MeasuredGoals.tsx:38](../../frontend/src/components/MeasuredGoals.tsx#L38) · [mobile/src/GoalMetadataForm.tsx:19](../../mobile/src/GoalMetadataForm.tsx#L19) · [R128](routes.md#r128) [R137](routes.md#r137) [R144](routes.md#r144) [R145](routes.md#r145) · [backend/platform/models.go:161](../../backend/platform/models.go#L161). Follow row links for remaining sources.
- Backend — Keep existing scoped contracts. Compare version and actor before applying. Follow API IDs on every linked row.
- Android — Android Back, 48 dp and TalkBack on /goals. iOS — VoiceOver, adaptive sheets, safe areas and 48 pt on /goals.
- Website — preserve #goals and repeat the corresponding role and stale-data path.
- Risk — Incorrect Goal scope, state or audience after handoff. Done requires the common gate above and [cases](cases.md#m05-t10) TC-M05-T10-001 through TC-M05-T10-008.
- M05-T10-ST01 · In Progress · Trace Goal setup and editing through Goal reminders with goal owner or leader. Apply the listed gap actions in /goals and its children. Preserve working actions..
- M05-T10-ST02 · Not Started · Compare the Goal projection with #goals after a retry, scope change and return through the detail route. Record a native reader trace..

### M05-T11 · Separate private plans from mentor review

Growth · P1 · M · **In Progress** · Depends on M04-T02

- Scope — [GAP-062](parity.md#gap-062), [GAP-063](parity.md#gap-063), [GAP-064](parity.md#gap-064)
- Today — The isolated website verified mentor feedback and employee access with an unassigned executive excluded. Native and recovery handoffs remain open. [Evidence](gates.md#message-export-and-mentor-review-follow-up)
- Target and acceptance — All listed outcomes in Growth match their row expectations and the negative cases leave no unauthorized change.
- Technical entry — [frontend/src/components/GrowthHub.tsx:38](../../frontend/src/components/GrowthHub.tsx#L38) · [mobile/src/GrowthScreen.tsx:51](../../mobile/src/GrowthScreen.tsx#L51) · [R167](routes.md#r167) [R168](routes.md#r168) [R169](routes.md#r169) · [backend/platform/development_models.go:15](../../backend/platform/development_models.go#L15). Follow row links for remaining sources.
- Backend — Keep existing scoped contracts. Compare version and actor before applying. Follow API IDs on every linked row.
- Android — Android Back, 48 dp and TalkBack on /growth. iOS — VoiceOver, adaptive sheets, safe areas and 48 pt on /growth.
- Website — preserve #goals and repeat the corresponding role and stale-data path.
- Risk — Incorrect DevelopmentPlan scope, state or audience after handoff. Done requires the common gate above and [cases](cases.md#m05-t11) TC-M05-T11-001 through TC-M05-T11-006.
- M05-T11-ST01 · In Progress · Trace Capabilities and plans through Mentor review with participant or mentor. Apply the listed gap actions in /growth and its children. Preserve working actions.
- M05-T11-ST02 · Not Started · Compare the DevelopmentPlan projection with #goals after a retry, scope change and return through the detail route. Record a native reader trace..

### M05-T12 · Make approved guidance easy to distinguish

Knowledge · P1 · M · **In Progress** · Depends on M04-T02

- Implementation evidence — Cited answers show source metadata and evidence excerpts. A cited source change removes stale answers from view. Native reader order and cross-role verification remain open.
- Scope — [GAP-065](parity.md#gap-065), [GAP-066](parity.md#gap-066), [GAP-067](parity.md#gap-067)
- Today — Keep provenance next to each answer and show stale source state
- Target and acceptance — All listed outcomes in Knowledge match their row expectations and the negative cases leave no unauthorized change.
- Technical entry — [frontend/src/components/KnowledgeHub.tsx:84](../../frontend/src/components/KnowledgeHub.tsx#L84) · [mobile/src/KnowledgeScreen.tsx:54](../../mobile/src/KnowledgeScreen.tsx#L54) · [R205](routes.md#r205) [R206](routes.md#r206) · [backend/platform/knowledge_models.go:13](../../backend/platform/knowledge_models.go#L13). Follow row links for remaining sources.
- Backend — Keep existing scoped contracts. Compare version and actor before applying. Follow API IDs on every linked row.
- Android — Android Back, 48 dp and TalkBack on /knowledge. iOS — VoiceOver, adaptive sheets, safe areas and 48 pt on /knowledge.
- Website — preserve #goals and repeat the corresponding role and stale-data path.
- Risk — Incorrect KnowledgeArticle scope, state or audience after handoff. Done requires the common gate above and [cases](cases.md#m05-t12) TC-M05-T12-001 through TC-M05-T12-006.
- M05-T12-ST01 · In Progress · Trace Search and detail through Cited answers with author and reviewer. Apply the listed gap actions in /knowledge and its children. Preserve working actions..
- M05-T12-ST02 · Not Started · Compare the KnowledgeArticle projection with #goals after a retry, scope change and return through the detail route. Record a native reader trace..

### M05-T13 · Close expense lifecycle gaps

Expenses · P0 · L · **In Progress** · Depends on M04-T02

- Scope — [GAP-068](parity.md#gap-068), [GAP-069](parity.md#gap-069), [GAP-070](parity.md#gap-070), [GAP-071](parity.md#gap-071), [GAP-072](parity.md#gap-072), [GAP-073](parity.md#gap-073), [GAP-074](parity.md#gap-074), [GAP-075](parity.md#gap-075), [GAP-144](parity.md#gap-144)
- Implementation evidence — Search expense code and description, filter project and creator and offer eligible void actions with reason and confirmation. The full correction and export paths remain open.
- Additional implementation — Correction preloads the latest draft or rejected claim and writes the captured expense version through the existing PATCH contract. A broader financial export still requires a policy decision.
- Today — The ledger searches title, vendor and invoice with status, year, department and category filters. Add code, description, project and eligible creator filters with reset on scope change Only create, assistance and decision controls located. Add a full draft editor with versioned correction Mobile decision union omits void. Add a reason, eligibility and explicit confirmation Website offers a detailed ledger download alongside reviewed export. Decide whether to allow the broader export on mobile with a fresh access check or document a formal exception
- Target and acceptance — All listed outcomes in Expenses match their row expectations and the negative cases leave no unauthorized change.
- Technical entry — [frontend/src/pages/Finance.tsx:268](../../frontend/src/pages/Finance.tsx#L268) · [mobile/src/FinanceScreen.tsx:56](../../mobile/src/FinanceScreen.tsx#L56) · [R103](routes.md#r103) [R104](routes.md#r104) · [backend/platform/finance_models.go:30](../../backend/platform/finance_models.go#L30). Follow row links for remaining sources.
- Backend — Keep existing scoped contracts. Compare version and actor before applying. Follow API IDs on every linked row.
- Android — Android Back, 48 dp and TalkBack on /finance. iOS — VoiceOver, adaptive sheets, safe areas and 48 pt on /finance.
- Website — preserve #finance and repeat the corresponding role and stale-data path.
- Risk — Incorrect Expense scope, state or audience after handoff. Done requires the common gate above and [cases](cases.md#m05-t13) TC-M05-T13-001 through TC-M05-T13-018.
- M05-T13-ST01 · In Progress · Trace Expense search and details through Full filtered ledger download with claimant and independent approver. Apply the listed gap actions in /finance and its children. Preserve working actions..
- M05-T13-ST02 · Not Started · Compare the Expense projection with #finance after a retry, scope change and return through the detail route. Record a native reader trace..

### M05-T14 · Explain spending limits and exports

Budgeting · P0 · L · **In Progress** · Depends on M04-T02,M05-T13

- Scope — [GAP-076](parity.md#gap-076), [GAP-077](parity.md#gap-077), [GAP-078](parity.md#gap-078), [GAP-079](parity.md#gap-079), [GAP-140](parity.md#gap-140), [GAP-141](parity.md#gap-141), [GAP-142](parity.md#gap-142), [GAP-143](parity.md#gap-143)
- Implementation evidence — Include budget period years in the year picker and allow personal claims within authorized expenses. The department finance dashboard, aggregates, history and exports remain open.
- Additional implementation — Financial year, category and budget totals share web calculations. Department and personal views filter the ledger, summaries and reviewed export rows. Finance history uses the server-scoped recent 1,000 events.
- Today — Native management lists editable amounts for finance authorities. Add read-only budget use and remaining amounts for eligible department heads and finance authorities No explicit perspective switch in the native ledger. Separate personal and department scopes including totals and export selection Only expense-derived years and list filtering were located. Add scoped summary, budget-only years and department drill-down A category filter exists without a spending breakdown. Add ranked totals with an accessible ledger shortcut Individual claim history exists without a cross-record feed. Load the scoped events and explain the latest 1000 event limit
- Target and acceptance — All listed outcomes in Budgeting match their row expectations and the negative cases leave no unauthorized change.
- Technical entry — [frontend/src/pages/Finance.tsx:603](../../frontend/src/pages/Finance.tsx#L603) · [mobile/src/FinanceManagement.tsx:66](../../mobile/src/FinanceManagement.tsx#L66) · [R097](routes.md#r097) [R103](routes.md#r103) [R159](routes.md#r159) [R160](routes.md#r160) · [backend/platform/finance_models.go:13](../../backend/platform/finance_models.go#L13). Follow row links for remaining sources.
- Backend — Keep existing scoped contracts. Compare version and actor before applying. Follow API IDs on every linked row.
- Android — Android Back, 48 dp and TalkBack on /finance. iOS — VoiceOver, adaptive sheets, safe areas and 48 pt on /finance.
- Website — preserve #finance and repeat the corresponding role and stale-data path.
- Risk — Incorrect Budget scope, state or audience after handoff. Done requires the common gate above and [cases](cases.md#m05-t14) TC-M05-T14-001 through TC-M05-T14-016.
- M05-T14-ST01 · In Progress · Trace Budget periods through Recent finance history across records with finance authority. Apply the listed gap actions in /finance and its children. Preserve working actions..
- M05-T14-ST02 · Not Started · Compare the Budget projection with #finance after a retry, scope change and return through the detail route. Record a native reader trace..

### M05-T15 · Protect private intake through reconciliation

Finance assistance · P0 · L · **In Progress** · Depends on M04-T02,M05-T13

- Implementation evidence — Statement review shows page position and allows moving backwards through the same normalized preview. The frozen import retry remains scoped to the original source. Protected row export and full native review remain open.
- Scope — [GAP-080](parity.md#gap-080), [GAP-081](parity.md#gap-081), [GAP-082](parity.md#gap-082), [GAP-083](parity.md#gap-083), [GAP-084](parity.md#gap-084), [GAP-085](parity.md#gap-085), [GAP-086](parity.md#gap-086)
- Today — Import listing and association history exist without a clear row export path. Add paged rows and protected export
- Target and acceptance — All listed outcomes in Finance assistance match their row expectations and the negative cases leave no unauthorized change.
- Technical entry — [frontend/src/components/FinanceAssistance.tsx:30](../../frontend/src/components/FinanceAssistance.tsx#L30) · [mobile/src/FinanceIntakeReview.tsx:33](../../mobile/src/FinanceIntakeReview.tsx#L33) · [R184](routes.md#r184) [R185](routes.md#r185) [R186](routes.md#r186) [R187](routes.md#r187) [R188](routes.md#r188) [R189](routes.md#r189) [R190](routes.md#r190) [R191](routes.md#r191) · [backend/platform/finance_assistance_models.go:11](../../backend/platform/finance_assistance_models.go#L11). Follow row links for remaining sources.
- Backend — Keep existing scoped contracts. Compare version and actor before applying. Follow API IDs on every linked row.
- Android — Android Back, 48 dp and TalkBack on /finance/assistance. iOS — VoiceOver, adaptive sheets, safe areas and 48 pt on /finance/assistance.
- Website — preserve #finance and repeat the corresponding role and stale-data path.
- Risk — Incorrect FinanceAssistanceIntake scope, state or audience after handoff. Done requires the common gate above and [cases](cases.md#m05-t15) TC-M05-T15-001 through TC-M05-T15-014.
- M05-T15-ST01 · In Progress · Trace Private intake through Reconcile and undo with authorized finance user. Apply the listed gap actions in /finance/assistance and its children. Preserve working actions..
- M05-T15-ST02 · Not Started · Compare the FinanceAssistanceIntake projection with #finance after a retry, scope change and return through the detail route. Record a native reader trace..

### M05-T16 · Make report scope and delivery explicit

Reports · P0 · L · **In Progress** · Depends on M04-T02,M05-T06

- Implementation evidence — Readable trend periods and numeric rows present the same values as the authorized summary. Native reader order and report workflow acceptance remain open.
- Scope — [GAP-087](parity.md#gap-087), [GAP-088](parity.md#gap-088), [GAP-089](parity.md#gap-089), [GAP-090](parity.md#gap-090), [GAP-091](parity.md#gap-091), [GAP-092](parity.md#gap-092), [GAP-093](parity.md#gap-093), [GAP-094](parity.md#gap-094)
- Today — Chart interpretation needs a compact text and table alternative
- Target and acceptance — All listed outcomes in Reports match their row expectations and the negative cases leave no unauthorized change.
- Technical entry — [frontend/src/pages/GoalsReports.tsx:136](../../frontend/src/pages/GoalsReports.tsx#L136) · [mobile/src/ReportScreen.tsx:85](../../mobile/src/ReportScreen.tsx#L85) · [R106](routes.md#r106) [R107](routes.md#r107) [R109](routes.md#r109) · [backend/platform/report_history_models.go:36](../../backend/platform/report_history_models.go#L36). Follow row links for remaining sources.
- Backend — Keep existing scoped contracts. Compare version and actor before applying. Follow API IDs on every linked row.
- Android — Android Back, 48 dp and TalkBack on /reports. iOS — VoiceOver, adaptive sheets, safe areas and 48 pt on /reports.
- Website — preserve #reports and repeat the corresponding role and stale-data path.
- Risk — Incorrect TaskFact scope, state or audience after handoff. Done requires the common gate above and [cases](cases.md#m05-t16) TC-M05-T16-001 through TC-M05-T16-016.
- M05-T16-ST01 · In Progress · Trace Summary, trends and rows through Orphan reports with authorized report reader. Apply the listed gap actions in /reports and its children. Preserve working actions..
- M05-T16-ST02 · Not Started · Compare the TaskFact projection with #reports after a retry, scope change and return through the detail route. Record a native reader trace..

### M05-T17 · Unify conversations, search and moderation

Connect · P0 · L · **In Progress** · Depends on M04-T02

- Implementation evidence — Connect search explains the scope of personal saved messages and shared pins. Native search, moderation and role handoff acceptance remains open.
- Scope — [GAP-095](parity.md#gap-095), [GAP-096](parity.md#gap-096), [GAP-097](parity.md#gap-097), [GAP-098](parity.md#gap-098), [GAP-099](parity.md#gap-099), [GAP-100](parity.md#gap-100)
- Today — Make shared versus personal scope explicit next to each action
- Target and acceptance — All listed outcomes in Connect match their row expectations and the negative cases leave no unauthorized change.
- Technical entry — [frontend/src/communication/NewConversation.tsx:19](../../frontend/src/communication/NewConversation.tsx#L19) · [mobile/src/ConnectList.tsx:135](../../mobile/src/ConnectList.tsx#L135) · [R058](routes.md#r058) [R059](routes.md#r059) [R060](routes.md#r060) · [backend/platform/communication_models.go:4](../../backend/platform/communication_models.go#L4). Follow row links for remaining sources.
- Backend — Keep existing scoped contracts. Compare version and actor before applying. Follow API IDs on every linked row.
- Android — Android Back, 48 dp and TalkBack on /chats. iOS — VoiceOver, adaptive sheets, safe areas and 48 pt on /chats.
- Website — preserve #connect and repeat the corresponding role and stale-data path.
- Risk — Incorrect Conversation scope, state or audience after handoff. Done requires the common gate above and [cases](cases.md#m05-t17) TC-M05-T17-001 through TC-M05-T17-012.
- M05-T17-ST01 · In Progress · Trace Direct, group and channel creation through Published briefing with authorized conversation participant. Apply the listed gap actions in /chats and its children. Preserve working actions..
- M05-T17-ST02 · Not Started · Compare the Conversation projection with #connect after a retry, scope change and return through the detail route. Record a native reader trace..

### M05-T18 · Keep long chats and shared media usable

Messaging · P0 · L · **In Progress** · Depends on M04-T02,M05-T17

- Scope — [GAP-101](parity.md#gap-101), [GAP-102](parity.md#gap-102), [GAP-103](parity.md#gap-103), [GAP-104](parity.md#gap-104), [GAP-105](parity.md#gap-105), [GAP-106](parity.md#gap-106), [GAP-107](parity.md#gap-107), [GAP-108](parity.md#gap-108), [GAP-109](parity.md#gap-109), [GAP-110](parity.md#gap-110)
- Today — Native selected export has an owner-only entry, purpose and independent-copy review. The endpoint verifies reviewed revisions and reuses an audit record on retry. Website legacy download passed. [Evidence](gates.md#message-export-and-mentor-review-follow-up)
- Target and acceptance — All listed outcomes in Messaging match their row expectations and the negative cases leave no unauthorized change.
- Technical entry — [frontend/src/communication/Connect.tsx:164](../../frontend/src/communication/Connect.tsx#L164) · [mobile/src/NativeConversation.tsx:66](../../mobile/src/NativeConversation.tsx#L66) · [R063](routes.md#r063) [R064](routes.md#r064) [R066](routes.md#r066) [R068](routes.md#r068) · [backend/platform/messages.go:14](../../backend/platform/messages.go#L14). Follow row links for remaining sources.
- Backend — Keep existing scoped contracts. Compare version and actor before applying. Follow API IDs on every linked row.
- Android — Android Back, 48 dp and TalkBack on /chat/[id]. iOS — VoiceOver, adaptive sheets, safe areas and 48 pt on /chat/[id].
- Website — preserve #connect and repeat the corresponding role and stale-data path.
- Risk — Incorrect Message scope, state or audience after handoff. Done requires the common gate above and [cases](cases.md#m05-t18) TC-M05-T18-001 through TC-M05-T18-020.
- M05-T18-ST01 · In Progress · Trace Latest and history sync through Selected message export with conversation participant. Apply the listed gap actions in /chat/[id] and its children. Preserve working actions.
- M05-T18-ST02 · Not Started · Compare the Message projection with #connect after a retry, scope change and return through the detail route. Record a native reader trace..

### M05-T19 · Show the audience before publishing private content

Published work · P0 · L · **In Progress** · Depends on M04-T02,M05-T18,M05-T06,M05-T13

- Scope — [GAP-111](parity.md#gap-111), [GAP-112](parity.md#gap-112), [GAP-113](parity.md#gap-113), [GAP-114](parity.md#gap-114), [GAP-115](parity.md#gap-115), [GAP-116](parity.md#gap-116), [GAP-117](parity.md#gap-117)
- Implementation evidence — Added explicit work action declarations with a title review, a frozen retry, and refresh of the server-issued actions used for task conversion.
- Today — Native draft review reads work actions without a matching declaration control. Add explicit split and confirmation
- Target and acceptance — All listed outcomes in Published work match their row expectations and the negative cases leave no unauthorized change.
- Technical entry — [frontend/src/communication/Structured.tsx:68](../../frontend/src/communication/Structured.tsx#L68) · [mobile/src/Structured.tsx:69](../../mobile/src/Structured.tsx#L69) · [R002](routes.md#r002) [R046](routes.md#r046) [R047](routes.md#r047) [R048](routes.md#r048) [R049](routes.md#r049) · [backend/platform/communication_requests.go:9](../../backend/platform/communication_requests.go#L9). Follow row links for remaining sources.
- Backend — Keep existing scoped contracts. Compare version and actor before applying. Follow API IDs on every linked row.
- Android — Android Back, 48 dp and TalkBack on /requests. iOS — VoiceOver, adaptive sheets, safe areas and 48 pt on /requests.
- Website — preserve #connect and repeat the corresponding role and stale-data path.
- Risk — Incorrect CommunicationRequest scope, state or audience after handoff. Done requires the common gate above and [cases](cases.md#m05-t19) TC-M05-T19-001 through TC-M05-T19-014.
- M05-T19-ST01 · In Progress · Trace Decision records and responses through Intake assignment and disposition with participant and triage lead. Apply the listed gap actions in /requests and its children. Preserve working actions..
- M05-T19-ST02 · Not Started · Compare the CommunicationRequest projection with #connect after a retry, scope change and return through the detail route. Record a native reader trace..

### M05-T20 · Deliver accessible call controls and reliable return

Calls · P0 · L · **In Progress** · Depends on M04-T02,M05-T18

- Scope — [GAP-118](parity.md#gap-118), [GAP-119](parity.md#gap-119), [GAP-120](parity.md#gap-120), [GAP-121](parity.md#gap-121), [GAP-122](parity.md#gap-122)
- Today — Android connected video calls expose start and stop controls and configure media projection consent. Both apps continue to render incoming shares. Signed Android publishing and iOS broadcast integration remain open. [Evidence](gates.md#finance-file-sharing-and-platform-offboarding)
- Target and acceptance — All listed outcomes in Calls match their row expectations and the negative cases leave no unauthorized change.
- Technical entry — [frontend/src/communication/Calls.tsx:29](../../frontend/src/communication/Calls.tsx#L29) · [mobile/src/Calls.tsx:102](../../mobile/src/Calls.tsx#L102) · [R010](routes.md#r010) [R011](routes.md#r011) [R014](routes.md#r014) · [backend/platform/communication_calls.go:13](../../backend/platform/communication_calls.go#L13). Follow row links for remaining sources.
- Backend — Keep existing scoped contracts. Compare version and actor before applying. Follow API IDs on every linked row.
- Android — Android Back, 48 dp and TalkBack on /calls. iOS — VoiceOver, adaptive sheets, safe areas and 48 pt on /calls.
- Website — preserve #connect and repeat the corresponding role and stale-data path.
- Risk — Incorrect CommunicationCall scope, state or audience after handoff. Done requires the common gate above and [cases](cases.md#m05-t20) TC-M05-T20-001 through TC-M05-T20-010.
- M05-T20-ST01 · In Progress · Trace Voice and video setup through History and redial with eligible participant. Apply the listed gap actions in /calls and its children. Preserve working actions.
- M05-T20-ST02 · Not Started · Compare the CommunicationCall projection with #connect after a retry, scope change and return through the detail route. Record a native reader trace..

### M05-T21 · Preserve source authorization and human confirmation

Assistance · P0 · L · **Not Started** · Depends on M04-T02,M05-T06

- Scope — [GAP-123](parity.md#gap-123), [GAP-124](parity.md#gap-124), [GAP-125](parity.md#gap-125), [GAP-126](parity.md#gap-126), [GAP-127](parity.md#gap-127)
- Today — Both client paths are present in source. Cross-client state and failure handling remain unverified.
- Target and acceptance — All listed outcomes in Assistance match their row expectations and the negative cases leave no unauthorized change.
- Technical entry — [frontend/src/components/ProjectChat.tsx:76](../../frontend/src/components/ProjectChat.tsx#L76) · [mobile/src/AiChatScreen.tsx:123](../../mobile/src/AiChatScreen.tsx#L123) · [R114](routes.md#r114) · [backend/platform/intelligence_models.go:82](../../backend/platform/intelligence_models.go#L82). Follow row links for remaining sources.
- Backend — Keep existing scoped contracts. Compare version and actor before applying. Follow API IDs on every linked row.
- Android — Android Back, 48 dp and TalkBack on /ai-chat. iOS — VoiceOver, adaptive sheets, safe areas and 48 pt on /ai-chat.
- Website — preserve #overview and repeat the corresponding role and stale-data path.
- Risk — Incorrect IntelligenceJob scope, state or audience after handoff. Done requires the common gate above and [cases](cases.md#m05-t21) TC-M05-T21-001 through TC-M05-T21-010.
- M05-T21-ST01 · Not Started · Trace Workspace AI chat through Reviewed publication with authorized requester. Apply the listed gap actions in /ai-chat and its children. Preserve working actions..
- M05-T21-ST02 · Not Started · Compare the IntelligenceJob projection with #overview after a retry, scope change and return through the detail route. Record a native reader trace..

### M05-T22 · Reconcile notification lists and device handoff

Inbox · P0 · L · **In Progress** · Depends on M04-T02,M05-T01

- Scope — [GAP-128](parity.md#gap-128), [GAP-129](parity.md#gap-129), [GAP-130](parity.md#gap-130), [GAP-131](parity.md#gap-131), [GAP-132](parity.md#gap-132), [GAP-133](parity.md#gap-133)
- Implementation evidence — Notification taps suppress concurrent duplicate handling. A temporary failure releases the hint so a later tap may retry. Verified provider delivery remains open. Inbox items and authenticated notification opens share recognized destinations. Component tests cover destination scope and fallback. Provider and OS acceptance remain open.
- Today — Clarify the scope of Mark all read across separate lists
- Target and acceptance — All listed outcomes in Inbox match their row expectations and the negative cases leave no unauthorized change.
- Technical entry — [frontend/src/components/AttentionInbox.tsx:62](../../frontend/src/components/AttentionInbox.tsx#L62) · [mobile/src/AttentionInbox.tsx:70](../../mobile/src/AttentionInbox.tsx#L70) · [R003](routes.md#r003) [R006](routes.md#r006) · [backend/platform/attention_models.go:6](../../backend/platform/attention_models.go#L6). Follow row links for remaining sources.
- Backend — Keep existing scoped contracts. Compare version and actor before applying. Follow API IDs on every linked row.
- Android — Android Back, 48 dp and TalkBack on /inbox. iOS — VoiceOver, adaptive sheets, safe areas and 48 pt on /inbox.
- Website — preserve #inbox and repeat the corresponding role and stale-data path.
- Risk — Incorrect AttentionItem scope, state or audience after handoff. Done requires the common gate above and [cases](cases.md#m05-t22) TC-M05-T22-001 through TC-M05-T22-012.
- M05-T22-ST01 · In Progress · Trace Action queue and source through Device registration and quiet hours (native extension) with recipient. Apply the listed gap actions in /inbox and its children. Preserve working actions..
- M05-T22-ST02 · Not Started · Compare the AttentionItem projection with #inbox after a retry, scope change and return through the detail route. Record a native reader trace..

## M06

### M06-T01 · Bound device lifecycle and retries

Inbox · P0 · L · **In Progress** · Depends on M02-T01,M02-T02

- Implementation evidence — Five actual provider attempts bound communication retries. Quiet-hour deferrals do not spend an attempt. Both workers retire only the exact registration that was rejected. Native registration serializes sign-in and notification opt-in in the active session, and rotated credentials follow that session. Signed token and OS lifecycle checks remain open.
- Scope — [GAP-128](parity.md#gap-128), [GAP-129](parity.md#gap-129), [GAP-130](parity.md#gap-130), [GAP-131](parity.md#gap-131), [GAP-132](parity.md#gap-132), [GAP-133](parity.md#gap-133) · N01–04
- Today — Session-local token opt-in and differing retry ceilings
- Target and acceptance — One bounded intent per eligible device and no retries after revocation
- Technical entry — [frontend/src/components/AttentionInbox.tsx:62](../../frontend/src/components/AttentionInbox.tsx#L62) · [mobile/src/AttentionInbox.tsx:70](../../mobile/src/AttentionInbox.tsx#L70) · [R003](routes.md#r003) [R006](routes.md#r006) · [backend/platform/attention_models.go:6](../../backend/platform/attention_models.go#L6). Follow row links for remaining sources.
- Backend — See service changes B01–B04. Use staged capabilities and sender doubles.
- Android — FCM channels, rotation, revoked token and killed-state capture. iOS — APNs entitlement, rotation, Focus and cold response capture.
- Website — preserve #inbox and repeat the corresponding role and stale-data path.
- Risk — Retiring a rotated token loses alerts. Done requires the common gate above and [cases](cases.md#m06-t01) TC-M06-T01-001 through TC-M06-T01-002.
- M06-T01-ST01 · In Progress · Implement N01–N04 and test provider rejection with fake clocks.
- M06-T01-ST02 · Not Started · Rotate a token after restart, revoke the device and inject transient failure.

### M06-T02 · Map business events to durable delivery

Inbox · P1 · L · **Not Started** · Depends on M06-T01

- Scope — [GAP-128](parity.md#gap-128), [GAP-129](parity.md#gap-129), [GAP-130](parity.md#gap-130), [GAP-131](parity.md#gap-131), [GAP-132](parity.md#gap-132), [GAP-133](parity.md#gap-133) · N05–06
- Today — Legacy items and attention differ
- Target and acceptance — Every approved event is accounted for once with approved copy
- Technical entry — [frontend/src/components/AttentionInbox.tsx:62](../../frontend/src/components/AttentionInbox.tsx#L62) · [mobile/src/AttentionInbox.tsx:70](../../mobile/src/AttentionInbox.tsx#L70) · [R003](routes.md#r003) [R006](routes.md#r006) · [backend/platform/attention_models.go:6](../../backend/platform/attention_models.go#L6). Follow row links for remaining sources.
- Backend — See service changes B01–B04. Use staged capabilities and sender doubles.
- Android — FCM channels, rotation, revoked token and killed-state capture. iOS — APNs entitlement, rotation, Focus and cold response capture.
- Website — preserve #inbox and repeat the corresponding role and stale-data path.
- Risk — Two producers can duplicate a notification. Done requires the common gate above and [cases](cases.md#m06-t02) TC-M06-T02-001 through TC-M06-T02-048.
- M06-T02-ST01 · Not Started · Review N05–N06 and each event with owners before enabling producers.
- M06-T02-ST02 · Not Started · Replay one fixture per event and compare authorized audience and state.

### M06-T03 · Unify tap, history and badge state

Inbox · P0 · L · **In Progress** · Depends on M04-T01,M06-T02

- Scope — [GAP-128](parity.md#gap-128), [GAP-129](parity.md#gap-129), [GAP-130](parity.md#gap-130), [GAP-131](parity.md#gap-131), [GAP-132](parity.md#gap-132), [GAP-133](parity.md#gap-133) · N07–10
- Implementation evidence — Label the legacy Mark all read scope. B03 now supplies authoritative counts and authorized history from [R265](routes.md#r265). Both clients use the same history cutoff when marking all read. Inbox items and authenticated notification opens share recognized destinations. Component tests cover destination scope and fallback. Provider and OS acceptance remain open.
- Additional implementation — A successful notification navigation counts toward deduplication. Network and temporary service failures preserve the ability to retry. Scope changes cancel old navigation and errors. Authoritative badge counts and provider testing remain open.
- Today — Detail routing differs by entry and badge scope
- Target and acceptance — No unauthorized detail, duplicated action or unexplained unread drift
- Technical entry — [frontend/src/components/AttentionInbox.tsx:62](../../frontend/src/components/AttentionInbox.tsx#L62) · [mobile/src/AttentionInbox.tsx:70](../../mobile/src/AttentionInbox.tsx#L70) · [R003](routes.md#r003) [R006](routes.md#r006) · [backend/platform/attention_models.go:6](../../backend/platform/attention_models.go#L6). Follow row links for remaining sources.
- Backend — See service changes B01–B04. Use staged capabilities and sender doubles.
- Android — FCM channels, rotation, revoked token and killed-state capture. iOS — APNs entitlement, rotation, Focus and cold response capture.
- Website — preserve #inbox and repeat the corresponding role and stale-data path.
- Risk — A tap may end another company call. Done requires the common gate above and [cases](cases.md#m06-t03) TC-M06-T03-001 through TC-M06-T03-002.
- M06-T03-ST01 · In Progress · Implement N07–N10 using one authorized resolver across all three surfaces.
- M06-T03-ST02 · In Progress · Tap from cold and warm states then mark read on another platform.

### M06-T04 · Qualify provider and OS behavior

Calls · P0 · L · **Not Started** · Depends on M06-T03

- Scope — [GAP-118](parity.md#gap-118), [GAP-119](parity.md#gap-119), [GAP-120](parity.md#gap-120), [GAP-121](parity.md#gap-121), [GAP-122](parity.md#gap-122) · N11–12
- Today — Signed delivery lacks current evidence
- Target and acceptance — All supported paths evidenced and OS exceptions explicitly accepted
- Technical entry — [frontend/src/communication/Calls.tsx:29](../../frontend/src/communication/Calls.tsx#L29) · [mobile/src/Calls.tsx:102](../../mobile/src/Calls.tsx#L102) · [R010](routes.md#r010) [R011](routes.md#r011) [R014](routes.md#r014) · [backend/platform/communication_calls.go:13](../../backend/platform/communication_calls.go#L13). Follow row links for remaining sources.
- Backend — See service changes B01–B04. Use staged capabilities and sender doubles.
- Android — FCM channels, rotation, revoked token and killed-state capture. iOS — APNs entitlement, rotation, Focus and cold response capture.
- Website — preserve #connect and repeat the corresponding role and stale-data path.
- Risk — Provider acceptance cannot prove display. Done requires the common gate above and [cases](cases.md#m06-t04) TC-M06-T04-001 through TC-M06-T04-022.
- M06-T04-ST01 · Not Started · Run N11–N12 and the device-state table with isolated APNs and FCM apps.
- M06-T04-ST02 · Not Started · Compare OS receipt, app open and authorized destination traces.

## M07

### M07-T01 · Verify accessible operation across routes

Workspace · P0 · L · **Not Started** · Depends on M05-*,M06-T03

- Scope — [GAP-009](parity.md#gap-009), [GAP-010](parity.md#gap-010), [GAP-011](parity.md#gap-011), [GAP-012](parity.md#gap-012), [GAP-013](parity.md#gap-013), [GAP-014](parity.md#gap-014) · A01–10
- Today — Native reading order and targets unmeasured
- Target and acceptance — No critical path requires sight, color, gesture only or precise taps
- Technical entry — [frontend/src/App.tsx:784](../../frontend/src/App.tsx#L784) · [mobile/src/Workspace.tsx:301](../../mobile/src/Workspace.tsx#L301) · [R090](routes.md#r090) [R097](routes.md#r097) · [backend/platform/models.go:29](../../backend/platform/models.go#L29). Follow row links for remaining sources.
- Backend — Keep existing scoped contracts. Compare version and actor before applying. Follow API IDs on every linked row.
- Android — Android Back, 48 dp and TalkBack on /home. iOS — VoiceOver, adaptive sheets, safe areas and 48 pt on /home.
- Website — preserve #overview and repeat the corresponding role and stale-data path.
- Risk — Automation misses reader focus. Done requires the common gate above and [cases](cases.md#m07-t01) TC-M07-T01-001 through TC-M07-T01-012.
- M07-T01-ST01 · Not Started · Apply A01–A10 to every screen including errors and empty states.
- M07-T01-ST02 · Not Started · Run TalkBack, VoiceOver, reduced motion, hardware keyboard and scaling matrix.

## M08

### M08-T01 · Profile dense lists and reconnect

Messaging · P1 · L · **In Progress** · Depends on M05-*,M06-T03

- Implementation evidence — The work-request endpoint has an opt-in, access-bound cursor. Older clients retain their 200-row response. Website and mobile follow authorized pages. Linux fixture and client checks passed. Dense-list and reconnect measurements remain open.
- Scope — [GAP-101](parity.md#gap-101), [GAP-102](parity.md#gap-102), [GAP-103](parity.md#gap-103), [GAP-104](parity.md#gap-104), [GAP-105](parity.md#gap-105), [GAP-106](parity.md#gap-106), [GAP-107](parity.md#gap-107), [GAP-108](parity.md#gap-108), [GAP-109](parity.md#gap-109), [GAP-110](parity.md#gap-110)
- Today — Eager page aggregation and polling cost unknown
- Target and acceptance — All budgets met with no lost draft or duplicate send
- Technical entry — [frontend/src/communication/Connect.tsx:164](../../frontend/src/communication/Connect.tsx#L164) · [mobile/src/NativeConversation.tsx:66](../../mobile/src/NativeConversation.tsx#L66) · [R063](routes.md#r063) [R064](routes.md#r064) [R066](routes.md#r066) [R068](routes.md#r068) · [backend/platform/messages.go:14](../../backend/platform/messages.go#L14). Follow row links for remaining sources.
- Backend — Measure B01–B05 before and after. Review handler boundaries and previous-version support.
- Android — Android Back, 48 dp and TalkBack on /chat/[id]. iOS — VoiceOver, adaptive sheets, safe areas and 48 pt on /chat/[id].
- Website — preserve #connect and repeat the corresponding role and stale-data path.
- Risk — Partial lists can misstate totals. Done requires the common gate above and [cases](cases.md#m08-t01) TC-M08-T01-001 through TC-M08-T01-002.
- M08-T01-ST01 · In Progress · Measure baseline budgets and compare incremental loads with stable anchors.
- M08-T01-ST02 · Not Started · Reconnect over slow network during a 10000-message scroll and queued send.

### M08-T02 · Recheck permissions and private file recovery

Directory · P0 · L · **Not Started** · Depends on M05-*,M06-T04

- Scope — [GAP-018](parity.md#gap-018), [GAP-019](parity.md#gap-019), [GAP-020](parity.md#gap-020), [GAP-021](parity.md#gap-021), [GAP-022](parity.md#gap-022), [GAP-023](parity.md#gap-023), [GAP-024](parity.md#gap-024)
- Today — Permission races require device and service evidence
- Target and acceptance — No readable stale in-app material or private telemetry survives scope loss
- Technical entry — [frontend/src/pages/Organization.tsx:66](../../frontend/src/pages/Organization.tsx#L66) · [mobile/src/PeopleScreen.tsx:94](../../mobile/src/PeopleScreen.tsx#L94) · [R097](routes.md#r097) [R211](routes.md#r211) · [backend/platform/models.go:29](../../backend/platform/models.go#L29). Follow row links for remaining sources.
- Backend — Measure B01–B05 before and after. Review handler boundaries and previous-version support.
- Android — Android Back, 48 dp and TalkBack on /people. iOS — VoiceOver, adaptive sheets, safe areas and 48 pt on /people.
- Website — preserve #people and repeat the corresponding role and stale-data path.
- Risk — External copies cannot be recalled. Done requires the common gate above and [cases](cases.md#m08-t02) TC-M08-T02-001 through TC-M08-T02-002.
- M08-T02-ST01 · Not Started · Run role matrix during download, switch, review and logout using isolated users.
- M08-T02-ST02 · Not Started · Inspect shared copies, app caches, logs and denied-access UX after revocation.

## M09

### M09-T01 · Certify client handoffs and web regression

Projects · P0 · L · **Not Started** · Depends on M07-T01,M08-T01,M08-T02

- Scope — [GAP-045](parity.md#gap-045), [GAP-046](parity.md#gap-046), [GAP-047](parity.md#gap-047), [GAP-048](parity.md#gap-048), [GAP-049](parity.md#gap-049), [GAP-138](parity.md#gap-138), [GAP-139](parity.md#gap-139)
- Today — No current three-client workflow proof
- Target and acceptance — CI and native evidence agree with accepted scopes and no blocking defects
- Technical entry — [frontend/src/pages/Projects.tsx:65](../../frontend/src/pages/Projects.tsx#L65) · [mobile/src/ExecutionControls.tsx:204](../../mobile/src/ExecutionControls.tsx#L204) · [R225](routes.md#r225) · [backend/platform/models.go:68](../../backend/platform/models.go#L68). Follow row links for remaining sources.
- Backend — Keep existing scoped contracts. Compare version and actor before applying. Follow API IDs on every linked row.
- Android — Android Back, 48 dp and TalkBack on /project-list. iOS — VoiceOver, adaptive sheets, safe areas and 48 pt on /project-list.
- Website — preserve #projects and repeat the corresponding role and stale-data path.
- Risk — Intermittent failures conceal regressions. Done requires the common gate above and [cases](cases.md#m09-t01) TC-M09-T01-001 through TC-M09-T01-002.
- M09-T01-ST01 · Not Started · Run all cases including six ordered platform pairs and previous client.
- M09-T01-ST02 · Not Started · Reconcile failures with data owners and rerun all affected tests.

### M09-T02 · Obtain role-based acceptance

Requests · P0 · L · **Not Started** · Depends on M09-T01

- Scope — [GAP-055](parity.md#gap-055), [GAP-056](parity.md#gap-056), [GAP-057](parity.md#gap-057)
- Today — No approval for proposed variations
- Target and acceptance — Signoff includes approved exceptions and all cross-company cases
- Technical entry — [frontend/src/pages/WorkRequests.tsx:183](../../frontend/src/pages/WorkRequests.tsx#L183) · [mobile/src/WorkRequestsScreen.tsx:72](../../mobile/src/WorkRequestsScreen.tsx#L72) · [R260](routes.md#r260) [R261](routes.md#r261) · [backend/platform/work_requests.go:19](../../backend/platform/work_requests.go#L19). Follow row links for remaining sources.
- Backend — Keep existing scoped contracts. Compare version and actor before applying. Follow API IDs on every linked row.
- Android — Android Back, 48 dp and TalkBack on /team-requests. iOS — VoiceOver, adaptive sheets, safe areas and 48 pt on /team-requests.
- Website — preserve #requests and repeat the corresponding role and stale-data path.
- Risk — Approving by screen misses outcomes. Done requires the common gate above and [cases](cases.md#m09-t02) TC-M09-T02-001 through TC-M09-T02-002.
- M09-T02-ST01 · Not Started · Run founder, department head, member, finance, viewer and operator scripts.
- M09-T02-ST02 · Not Started · Record decisions and repeat changed journeys with accessibility participants.

## M10

### M10-T01 · Rehearse migration, store builds and rollback

Company · P0 · L · **Not Started** · Depends on M09-T02

- Scope — [GAP-015](parity.md#gap-015), [GAP-016](parity.md#gap-016), [GAP-017](parity.md#gap-017)
- Today — Preview profile targets production
- Target and acceptance — Staging smoke and restore succeed with old and new clients
- Technical entry — [frontend/src/components/EntityForm.tsx:73](../../frontend/src/components/EntityForm.tsx#L73) · [mobile/src/CompanySettingsScreen.tsx:42](../../mobile/src/CompanySettingsScreen.tsx#L42) · [R091](routes.md#r091) [R092](routes.md#r092) · [backend/platform/models.go:5](../../backend/platform/models.go#L5). Follow row links for remaining sources.
- Backend — Review migration mirrors, previous client fixtures and reversible provider flags.
- Android — Signed AAB plus installed test build. iOS — Signed archive and TestFlight candidate.
- Website — preserve #settings and repeat the corresponding role and stale-data path.
- Risk — Store rollback is delayed. Done requires the common gate above and [cases](cases.md#m10-t01) TC-M10-T01-001 through TC-M10-T01-002.
- M10-T01-ST01 · Not Started · Build isolated signed release candidates, verify provider environment and migration mirrors.
- M10-T01-ST02 · Not Started · Restore fixture backup, revert flags and serve previous API-compatible assets.

### M10-T02 · Gate rollout and post-release checks

Inbox · P0 · L · **Not Started** · Depends on M10-T01

- Scope — [GAP-128](parity.md#gap-128), [GAP-129](parity.md#gap-129), [GAP-130](parity.md#gap-130), [GAP-131](parity.md#gap-131), [GAP-132](parity.md#gap-132), [GAP-133](parity.md#gap-133)
- Today — Device delivery and service health need independent gates
- Target and acceptance — Authorized release only after go decision and successful recovery rehearsal
- Technical entry — [frontend/src/components/AttentionInbox.tsx:62](../../frontend/src/components/AttentionInbox.tsx#L62) · [mobile/src/AttentionInbox.tsx:70](../../mobile/src/AttentionInbox.tsx#L70) · [R003](routes.md#r003) [R006](routes.md#r006) · [backend/platform/attention_models.go:6](../../backend/platform/attention_models.go#L6). Follow row links for remaining sources.
- Backend — Review migration mirrors, previous client fixtures and reversible provider flags.
- Android — Signed AAB plus installed test build. iOS — Signed archive and TestFlight candidate.
- Website — preserve #inbox and repeat the corresponding role and stale-data path.
- Risk — Regression escapes small cohorts. Done requires the common gate above and [cases](cases.md#m10-t02) TC-M10-T02-001 through TC-M10-T02-002.
- M10-T02-ST01 · Not Started · Prepare release notes, support playbook, dashboards and staged rollout approvals.
- M10-T02-ST02 · Not Started · Simulate provider degradation and confirm stop conditions with on-call owner.

## Dependencies

| Task | Work package | Priority | Predecessors | Status | Cases |
| --- | --- | --- | --- | --- | --- |
| M01-T01 | Freeze scope and reproduce the baseline | P1 | — | In Progress | TC-M01-T01-001…002 |
| M01-T02 | Capture representative hardware baselines | P0 | M01-T01 | Blocked | TC-M01-T02-001…002 |
| M02-T01 | Fence session recovery and scoped reads | P0 | M01-T01 | In Progress | TC-M02-T01-001…002 |
| M02-T02 | Define additive API and file contracts | P0 | M01-T01 | In Progress | TC-M02-T02-001…002 |
| M03-T01 | Unify Gluestack tokens and controls | P1 | M02-T01,M01-T02 | Not Started | TC-M03-T01-001…002 |
| M03-T02 | Standardize sheets and feedback | P1 | M03-T01 | Not Started | TC-M03-T02-001…002 |
| M04-T01 | Join role landing and global navigation | P1 | M03-T01,M03-T02 | In Progress | TC-M04-T01-001…002 |
| M04-T02 | Make account recovery and search discoverable | P1 | M04-T01,M02-T02 | In Progress | TC-M04-T02-001…002 |
| M05-T01 | Secure sign-in and recovery | P0 | M04-T02 | In Progress | TC-M05-T01-001…016 |
| M05-T02 | Align role landing and navigation | P0 | M04-T02 | In Progress | TC-M05-T02-001…012 |
| M05-T03 | Separate company administration from personal settings | P1 | M04-T02 | In Progress | TC-M05-T03-001…006 |
| M05-T04 | Make directory access and reporting lines explicit | P0 | M04-T02 | In Progress | TC-M05-T04-001…014 |
| M05-T05 | Finish invite and onboarding journeys | P0 | M04-T02,M05-T04 | In Progress | TC-M05-T05-001…012 |
| M05-T06 | Restore task views and predictable task editing | P0 | M04-T02,M05-T04 | In Progress | TC-M05-T06-001…036 |
| M05-T07 | Align project discovery and accountability | P0 | M04-T02,M05-T04,M05-T06 | In Progress | TC-M05-T07-001…014 |
| M05-T08 | Connect agenda, capacity and schedule review | P0 | M04-T02,M05-T06 | In Progress | TC-M05-T08-001…010 |
| M05-T09 | Unify team request triage | P0 | M04-T02,M05-T06 | In Progress | TC-M05-T09-001…006 |
| M05-T10 | Clarify goals, measurement and reminders | P1 | M04-T02 | In Progress | TC-M05-T10-001…008 |
| M05-T11 | Separate private plans from mentor review | P1 | M04-T02 | In Progress | TC-M05-T11-001…006 |
| M05-T12 | Make approved guidance easy to distinguish | P1 | M04-T02 | In Progress | TC-M05-T12-001…006 |
| M05-T13 | Close expense lifecycle gaps | P0 | M04-T02 | In Progress | TC-M05-T13-001…018 |
| M05-T14 | Explain spending limits and exports | P0 | M04-T02,M05-T13 | In Progress | TC-M05-T14-001…016 |
| M05-T15 | Protect private intake through reconciliation | P0 | M04-T02,M05-T13 | In Progress | TC-M05-T15-001…014 |
| M05-T16 | Make report scope and delivery explicit | P0 | M04-T02,M05-T06 | In Progress | TC-M05-T16-001…016 |
| M05-T17 | Unify conversations, search and moderation | P0 | M04-T02 | In Progress | TC-M05-T17-001…012 |
| M05-T18 | Keep long chats and shared media usable | P0 | M04-T02,M05-T17 | In Progress | TC-M05-T18-001…020 |
| M05-T19 | Show the audience before publishing private content | P0 | M04-T02,M05-T18,M05-T06,M05-T13 | In Progress | TC-M05-T19-001…014 |
| M05-T20 | Deliver accessible call controls and reliable return | P0 | M04-T02,M05-T18 | In Progress | TC-M05-T20-001…010 |
| M05-T21 | Preserve source authorization and human confirmation | P0 | M04-T02,M05-T06 | Not Started | TC-M05-T21-001…010 |
| M05-T22 | Reconcile notification lists and device handoff | P0 | M04-T02,M05-T01 | In Progress | TC-M05-T22-001…012 |
| M06-T01 | Bound device lifecycle and retries | P0 | M02-T01,M02-T02 | In Progress | TC-M06-T01-001…002 |
| M06-T02 | Map business events to durable delivery | P1 | M06-T01 | Not Started | TC-M06-T02-001…048 |
| M06-T03 | Unify tap, history and badge state | P0 | M04-T01,M06-T02 | In Progress | TC-M06-T03-001…002 |
| M06-T04 | Qualify provider and OS behavior | P0 | M06-T03 | Not Started | TC-M06-T04-001…022 |
| M07-T01 | Verify accessible operation across routes | P0 | M05-*,M06-T03 | Not Started | TC-M07-T01-001…012 |
| M08-T01 | Profile dense lists and reconnect | P1 | M05-*,M06-T03 | In Progress | TC-M08-T01-001…002 |
| M08-T02 | Recheck permissions and private file recovery | P0 | M05-*,M06-T04 | Not Started | TC-M08-T02-001…002 |
| M09-T01 | Certify client handoffs and web regression | P0 | M07-T01,M08-T01,M08-T02 | Not Started | TC-M09-T01-001…002 |
| M09-T02 | Obtain role-based acceptance | P0 | M09-T01 | Not Started | TC-M09-T02-001…002 |
| M10-T01 | Rehearse migration, store builds and rollback | P0 | M09-T02 | Not Started | TC-M10-T01-001…002 |
| M10-T02 | Gate rollout and post-release checks | P0 | M10-T01 | Not Started | TC-M10-T02-001…002 |
