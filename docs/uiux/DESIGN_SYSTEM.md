# Workspace native design system

> **Replaced.** This is the old design of the mobile app, kept as history. The new design is in the skill [workplace-mobile-ui](../../.claude/skills/workplace-mobile-ui/SKILL.md) and in [docs/mobile-design](../mobile-design/README.md). Build no new screen from this page. It describes only the old screens that still exist until the [redesign](../mobile-redesign/PLAN.md) is finished.

The system follows device appearance. [Review the screen captures](redesign-preview/index.html) alongside the [verification ledger](NATIVE_REDESIGN_2026-12-22.md). A warm canvas separates centered content from the system chrome, ink colors support dense work and finance data, and Workspace orange identifies the primary action and current selection. Native system fonts provide consistent script coverage and respect the platform text scale.

Use a specific title and one clear next action. Beneath the title, show the records or decisions people came to resolve. Group supporting information with flat separators and reserve bordered panels for related form fields, review summaries and grouped tools. Fit inputs and actions at narrow widths before optimizing the tablet arrangement.

| Layer | Source | Use |
| --- | --- | --- |
| Color, spacing, type and dimensions | [mobileTheme](../../mobile/src/mobileTheme.ts) | Shared names and contrast pairs |
| Component primitives | [GluestackUI](../../mobile/src/GluestackUI.tsx) | App-owned Gluestack v5 components and Uniwind recipes for Android and iOS |
| Screen and section composition | [MobileUI](../../mobile/src/MobileUI.tsx) | Heading, record, filter, empty and feedback treatments |
| Interaction | [ConnectUI](../../mobile/src/ConnectUI.tsx) | Actions, fields, sheets, chat and identity presentation |
| Company context | [WorkspaceFrame](../../mobile/src/WorkspaceFrame.tsx) | Safe-area ownership, readable width, scoped content and company selection |

Protect ownership and authorization boundaries when an asynchronous read rechecks the company or role. Clear, actionable feedback should explain pending writes, refresh errors and stale review snapshots. Keep existing decisions and confirmations for irreversible or role-sensitive operations. [Component library](COMPONENT_LIBRARY.md) · [Token reference](DESIGN_TOKENS.md)

Use the shared Gluestack components for layouts, typography, inputs, images, and interactions. Keep platform presentation for iOS page sheets, full-screen calls, the date picker, and device permissions. Lists and keyboard frames use their native hosts for virtualization, safe areas, and keyboard handling.
