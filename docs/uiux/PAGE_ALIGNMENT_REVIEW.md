# Mobile page alignment review

The Expo Router sweep visited all 34 paths at 320 CSS pixels. It used the local QA backend with an in-memory token adapter and allowed read requests from application screens. The QA dataset lacked conversation, intake and report records for the detail paths, so a follow-up supplied fictional responses for those three detail screens. No business records were written to the local database by the browser sweep.

Separate React Native Web fixtures ran 109 checks at 320 and 390 CSS pixels, including a 1.6× text proxy, short chat viewports, long names and modal content. The checks recorded no viewport overflow, measured heading clipping or browser runtime errors after the fixes. Fourteen People cases still measured text extending a few pixels past its immediate text box while staying within the viewport. Native keyboard, system text and safe-area behavior still require device verification. [Measurements and route results](evidence/test-results/page-alignment-review.json)

| Area visited | Result |
| --- | --- |
| Sign-in, authenticator, recovery, password reset, Account, More and Inbox | Centered sign-in branding and kept the heading intact at narrow width. Account, Inbox, More and staged verification controls fit their checked layouts. |
| Chats, conversation and Calls | At 320 × 640 with enlarged text, usable chat history went from 0 px to 222 px with tools closed and 166 px with tools open. The composer actions fit on one row. Call choices show direct-message participant names, and the active call keeps Leave visible while media controls scroll. |
| Work, task, planning, workload, calendar, projects and project detail | Left-aligned Back controls and kept a long project department option within the frame. Its right edge moved from 710 px to 300 px in a 320 px viewport. Checked project defaults, milestones, task creation and calendar export. |
| Finance, finance assistance, expense, team requests, intake and intake detail | Kept receipt instructions above the field and shortened the request title placeholder. Checked expense actions, budget, request creation, timeline and selected intake. |
| People directory, person, onboarding, presets, access review and departure | Removed blank space left by inactive loading notices. Shortened the access editor heading, let the person name wrap in the body, moved the departure Back action to the top and added a persistent invitation email label. |
| Overview, goals, goal detail, development, knowledge, reports, report detail and local assistance | Shared headings now fit their containers. The Development title fits on one line at 320 px with enlarged text. The Reports Back control moved to the left edge of the content. |

Ten Back controls navigated successfully in the Expo Router browser run. The measured label starts 1 CSS pixel from the page heading edge because of the action border. The shared control retained its 48-pixel minimum height. Goals also needed a destination when it opens without navigation history. Projects, Requests, Finance and Finance assistance now wait for session restore before comparing the company in the link. Each opened at its intended path on retest. [Route results](evidence/test-results/page-alignment-review.json)

| Fixture at 320 px | Before | After |
| --- | --- | --- |
| Reports Back | [Centered label](evidence/browser/alignment-review/reports-back-before.png) | [Left-aligned label](evidence/browser/alignment-review/reports-back-after.png) |
| Conversation | [Controls fill the viewport](evidence/browser/alignment-review/chat-before.png) | [Visible message history](evidence/browser/alignment-review/chat-after.png) |
| Edit company access | [Long sheet heading](evidence/browser/alignment-review/people-edit-before.png) | [Compact heading and wrapped name](evidence/browser/alignment-review/people-edit-after.png) |

Local source commits are `05b7fe6` for shared alignment, `b4aa9ac` for People, `55068d1` for forms, `e7ce042` for entry and communication, `14871ee` for module link restoration, and `4c5603e` for Goals Back navigation.
