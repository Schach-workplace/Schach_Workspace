# The app in the look of the company

Owner, 1 January 2027: the look follows the tenant, KaroTrip for KaroTrip and Schach Engineers for Schach. One app, one icon, the name stays Workspace.

## Which look
- `lookOf(company)` in `mobile/src/features/look/companyLook.ts` is the only place that decides. KaroTrip: the letters of the name or of the short name begin with "karotrip". Every other company has the look of Schach Engineers, as before.
- The name counts too, because the short name can be changed and the first company of a server begins with "workspace".
- The phone keeps the look of the open company under one key, without a person or an ID. It is removed at sign-out. Without it the app does not know the company and shows only its own mark and name, Workspace.

## What changes with the look
| Place | Schach Engineers | KaroTrip | Not known (signed out) |
|---|---|---|---|
| First picture of the phone | helmet | whole KaroTrip name | mark and name of the app, no company (owner, 1 January 2027) |
| Opening | building goes up | plane flies its route over the globe | only this picture, short |
| Line in the opening | safety line | none, "dare to dream" is in the logo | none |
| Sign in, code page | - | - | the word Workspace (owner, 1 January 2027) |
| Home, top bar and incoming call | helmet | whole KaroTrip name | - |
| Home picture, 18 pieces | five products | flights, hotels, visas | - |
| Switch company | logo of each company in the list | same | - |

- iPhone and Android before 12 have one fixed first picture: the mark and name of the app. Android 12 and newer keeps the picture of the company (`SplashScreen.setSplashScreenTheme`).
- Colours of buttons and states stay the same in both looks. The red of KaroTrip is only in its logo, because red means late or failed in this app.
- The rules of `openingRule.ts` stay. Reduce motion shows the finished picture.

## Tests
Unit: `lookOf`, keeping and removing the look, the places of the opening for each look, pieces of each new picture. Component: opening, Home, Sign in and the switch sheet in both looks. On the Android emulator: start signed out, start in each company, switch, start again.
