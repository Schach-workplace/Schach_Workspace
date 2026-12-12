# Accessibility verification

The shared design uses explicit labels and state semantics for search, text fields, buttons, status notices, selected filters, unread notifications, sheets and onboarding progress. Shared interactions use 48 logical units. The workspace identity mark is presentational, detailed records expose useful accessible names, and error and success feedback uses distinct wording and color. [Components](COMPONENT_LIBRARY.md)

The shared surface and foreground pairs are evaluated using the WCAG relative luminance calculation. Button, filter and state behavior has component test coverage. Browser evidence covers narrow widths and a 1.6× CSS text-size proxy. These checks establish evidence for the measured examples. [WCAG 2.2 contrast calculation](https://www.w3.org/WAI/WCAG22/Understanding/contrast-minimum.html)

Measured contrast ratios were 14.65:1 for body text on canvas, 7.46:1 for secondary text on white, 6.37:1 for the primary action, 5.71:1 for selected text, 7.26:1 for error text, 7.05:1 for success text, 5.48:1 for disabled text, and 3.53:1 for the input edge against white.

| Check | Result or follow-up |
| --- | --- |
| Shared touch targets and disabled state | The component tests check 48-unit targets, selection, busy, expanded and disabled semantics. |
| Auth inputs, reset and account fields | Visible labels, native keyboard types, focus feedback and accessible password visibility implemented. |
| Lists and long text | Wrapping filters, bounded content widths and fixture cases at 320, 390 and 430 CSS pixels. |
| Assistive reading order | Source reviewed. Verify sequential native swipes on both systems. |
| Sheets and keyboard | Source and component tests cover close behavior and keeping protected controls available. Verify native back, dismissal, focus and keyboard movements on devices. |
| Reduced motion | Shared sheets use no custom animation. System navigation remains platform-managed. Verify actual reduced-motion settings on-device. |

No WCAG conformance claim is made. The required native checks remain in the [release gates](KNOWN_LIMITATIONS.md).
