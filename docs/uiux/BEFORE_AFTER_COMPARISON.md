# Before and after comparison

## Evidence method

The component fixture uses the actual React Native source rendered by React Native Web in Edge, with fictional data and a read-only API adapter. It does not send external requests. The two snapshots use the same fixture and geometry, with baseline revision `0ad6737`. It covers 56 configurations per snapshot at 320, 390 and 430 CSS pixels, including empty states, reduced-height views and a 1.6× text proxy. The reports recorded zero runtime errors, external requests, horizontal viewport overflow and measured screen-heading clipping. The redesigned run recorded one canceled local module request. Its path is stored relative to the fixture. [Baseline results](evidence/test-results/component-layout-before.json) · [Redesigned results](evidence/test-results/component-layout-after.json)

## Visual differences

| Screen | Checked change | Before | After |
| --- | --- | --- | --- |
| Sign in | Clear heading and field labels, grouped controls and centered Workspace wordmark | [390](evidence/browser/before/login-390.png) | [390](evidence/browser/after/login-390.png), [320 large text](evidence/browser/after/login-large-320.png) |
| Module directory | Visible search label and grouped navigation | [390](evidence/browser/before/modules-390.png) | [390](evidence/browser/after/modules-390.png) |
| Work | Distinct search, current status and primary task action | [390](evidence/browser/before/work-390.png) | [390](evidence/browser/after/work-390.png) |
| Finance | Expense search and status, independent secondary filters and legible action | [390](evidence/browser/before/finance-390.png) | [390](evidence/browser/after/finance-390.png), [320 large text](evidence/browser/after/finance-large-320.png) |
| Reports | Results hierarchy and discrete filter controls | [390](evidence/browser/before/reports-390.png) | [390](evidence/browser/after/reports-390.png) |
| Chat | Sender alignment and composition controls | [390](evidence/browser/before/chat-390.png) | [390](evidence/browser/after/chat-390.png) |
| Calendar | Deadline rows and stable agenda geometry | [390](evidence/browser/before/agenda-390.png) | [390](evidence/browser/after/agenda-390.png) |
| People | Search, management actions and compact directory rows | [390](evidence/browser/before/people-390.png) | [390](evidence/browser/after/people-390.png) |

The folders retain 27 captures each, spanning 18 fixture views with selected narrow counterparts. The final wordmark update has a separate centering test on 390 and 320 CSS pixels. The group center was 0 px and −0.008 px from viewport center, respectively. [Centering results](evidence/test-results/wordmark-layout.json)

A separate fixture renders the actual Expo Router tabs through React Native Web with synthetic workspace state and route content. At 320 and 390 CSS pixels all five icon centers matched their tab centers. All labels had 7 CSS pixels of bottom clearance, and switching through all tabs worked. The browser accessibility tree exposed each destination and the Inbox count. [320 px](evidence/browser/after/tabs-320.png) · [390 px](evidence/browser/after/tabs-390.png) · [Geometry and actions](evidence/test-results/tabs-layout.json)

The native Android and iOS directories describe the evidence still required. CSS geometry does not cover the platform keyboards, system font settings, assistive reading gestures or hardware insets. [Android evidence](evidence/android/README.md) · [iOS evidence](evidence/ios/README.md)
