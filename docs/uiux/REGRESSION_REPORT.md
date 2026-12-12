# Regression coverage

The work preserved API and database behavior at the existing server boundary. Role or capability checks still gate work, membership, invitations, finance activities, exports, and unpublished or derived records. Native forms preserve reviewed versions, pending source proofs, disabled or stale states, and original retry payloads.

| Area | Focused regression evidence |
| --- | --- |
| Auth, account, Inbox, calling and messaging | 67 component tests covered credential and recovery steps, token-scoped settings, search retry, sender alignment, scope-specific activity, and call availability. |
| Work, finance and reporting | 118 focused tests covered scoped data, finance amounts and canonical payment methods, independent approval, unknown outcomes and current export authorization. |
| Planning, workloads, calendar, requests and projects | 65 focused tests covered 50-item agendas, civil date display, requests after company switches, schedule review and current project scope. |
| People governance | 23 focused tests covered editable draft retention, changing authority, reviewed versions and explicit destructive confirmations. |
| Deep-link navigation | 54 focused tests covered task, expense, report and chat fallbacks plus ordinary history behavior. |
| Shared navigation and Expo Go | Five distinct bottom-bar icons, readable labels, selected presentation, safe-area sizing, and an unread badge withdrawn when not in current scope. The Expo Go launcher disallows restoring a saved session from another API origin. |
| Browser fixtures | 56 configurations before and after. No measured viewport overflow or heading clipping. Browser fixtures exclude platform and real-data effects. |

These runs overlap and are not additive. Some existing tests print React `act` warnings. The first combined redesign run also surfaced test adapters that assumed the old filters, status wrappers, or unlabeled glyphs. They were updated to assert the new semantics, and the affected cases passed on rerun. [Final test report](TEST_REPORT.md) · [Known limitations](KNOWN_LIMITATIONS.md)
