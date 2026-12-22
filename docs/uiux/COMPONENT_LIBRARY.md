# Component library

| Component | States and usage | Source |
| --- | --- | --- |
| `Action` and `Button` | Gluestack button with explicit primary, secondary, tertiary and destructive variants. Keep selected, pressed, focused, disabled, busy and expanded states independent of the label. Supply a distinct label for an icon-like action. | [ConnectUI](../../mobile/src/ConnectUI.tsx), [GluestackUI](../../mobile/src/GluestackUI.tsx) |
| `ScreenHeading`, `SectionHeading`, `Surface` | Shared title hierarchy, wrapping action area and grouping for a form or record summary. | [MobileUI](../../mobile/src/MobileUI.tsx) |
| `FilterBar`, `RecordCard` | Wrapping filter controls with visible and announced selection. Records expose their title, detail, status and destination to assistive technology. | [MobileUI](../../mobile/src/MobileUI.tsx) |
| `EmptyState`, `StatusNotice` | Distinguish absent data, an empty search, a loading read, a recoverable error and success. Give a retry when a read fails. | [MobileUI](../../mobile/src/MobileUI.tsx) |
| `FeedbackBanner` | Show transient action confirmations, warnings and failures at the top of the active screen or sheet. Keep validation and retry instructions in the form. | [FeedbackBanner](../../mobile/src/FeedbackBanner.tsx) |
| `Sheet`, `KeyboardFrame` | Safe-area content, a close control, software keyboard accommodation and protected dismissal while busy. One vertical scroll owner. | [ConnectUI](../../mobile/src/ConnectUI.tsx), [KeyboardFrame](../../mobile/src/KeyboardFrame.tsx) |
| Field and password visibility | Gluestack Input and Textarea keep labels, focus, editing state and keyboard input types. Password visibility exposes an accessible action. | [GluestackUI](../../mobile/src/GluestackUI.tsx), [PasswordInput](../../mobile/src/PasswordInput.tsx) |
| Checkboxes, avatars, progress and images | Controlled Gluestack Checkbox updates the acceptance checklist. Avatar renders initials, Progress exposes task progress, and Image supports local icons and authorized previews. | [GluestackUI](../../mobile/src/GluestackUI.tsx) |
| Date and time | Reuse the native picker and the established civil-date and zoned instant models. | [DeadlinePicker](../../mobile/src/DeadlinePicker.tsx), [workDates](../../mobile/src/workDates.ts) |
| Confirmations and native permissions | Reuse system consent and existing confirmation helpers for logout, destructive actions, file and media access. | [confirmAction](../../mobile/src/confirmAction.ts), [Calls](../../mobile/src/Calls.tsx) |
| Navigation | Home, Tasks, Chat, Inbox and More with aligned outline icons, text labels, a selected surface and scoped Inbox count. The bar reserves bottom-inset space and sizes its labels up to 1.6×. Company access determines available modules. | [Tab layout](../../mobile/src/app/(tabs)/_layout.tsx), [ModuleDirectory](../../mobile/src/ModuleDirectory.tsx) |

Semantically equivalent native controls remain in use for switches and pickers. The app does not need standalone checkout, booking or storefront components. Progress is explicit in onboarding and long-running actions. Add new visual states only where an actual workflow needs them.
