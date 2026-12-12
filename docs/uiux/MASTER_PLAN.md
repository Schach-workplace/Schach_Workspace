# Native Workspace UI/UX transformation

The scope is the Expo Workspace client on Android and iOS. The work covers entry and recovery, company navigation, work reviews, service requests, projects, planning and calendar, finance and reports, communication, and the People and learning modules. The source map identifies the routes and conditional panels in scope. [Screen inventory](SCREEN_INVENTORY.md)

1. Establish the baseline at `0ad6737` on an isolated local branch. Record existing warnings and capture fictional component layouts.
2. Consolidate typographic, semantic and spacing tokens. Apply them first to entry, company context, work, finance and reports.
3. Extend shared controls and module-specific improvements to remaining flows. Keep route parameters, authority checks, transaction review and audit semantics intact.
4. Validate the whole app with repository tests and Android and iOS bundle exports. Compare fresh browser fixture captures to the baseline and track real device checks separately.
5. Review the complete diff, update the evidence, and record logical local commits. Use the tracker to see which gates passed or remain open. [Implementation tracker](IMPLEMENTATION_TRACKER.md)

Native acceptance requires an installed app and a real or supported emulated target for each platform. Check contrasting type and control edges, voice navigation, keyboard overlap, large text, scrolling, permission denial, offline recovery and the business journey pass rate together before recommending release.
