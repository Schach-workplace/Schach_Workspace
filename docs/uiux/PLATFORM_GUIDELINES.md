# Android and iOS guidelines

- Share the content model and brand. Use native text scaling, date entry, authentication autofill, permission prompts and keyboard behavior. Preserve device Back and stack Back, modal escape, notification destinations and scoped deep links. [Expo Router SDK 58](https://docs.expo.dev/versions/v58.0.0/sdk/router/)
- Use a 48 logical unit minimum for shared controls. Validate safe areas, input visibility, target spacing, Android gesture Back and spoken selection and status exposure on a device. [Android accessibility guidance](https://developer.android.com/guide/topics/ui/accessibility/apps)
- Verify portrait phones and iPad within the current app configuration. Check Dynamic Type, VoiceOver reading order, notch insets, sheet close behavior and the signed-out recovery flow on iOS. [Apple accessibility guidance](https://developer.apple.com/design/human-interface-guidelines/accessibility)
- Keep text readable and combine semantic color with meaningful words or selection indicators. Separate source contrast checks, browser geometry checks and native behavior checks in reports. [WCAG contrast](https://www.w3.org/WAI/WCAG22/Understanding/contrast-minimum.html)

Calls and remote push require the applicable native build and provider configuration. Device-dependent permission, notification and media behavior is tracked in [Known limitations](KNOWN_LIMITATIONS.md).
