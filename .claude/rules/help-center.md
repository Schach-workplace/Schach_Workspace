---
paths:
  - "frontend/src/**/*.{ts,tsx}"
  - "mobile/src/**/*.{ts,tsx}"
  - "shared/**/*.ts"
  - "backend/platform/**/*.go"
---

# Help center

The website and the app have a help center that describes these screens (`shared/help/README.md`). If your change alters what people see, may do or have to do, correct the articles in the same commit. Before you finish, run `node scripts/help/check.mjs`, read every article that it names beside the new code, and only then run `node scripts/help/check.mjs seen <id>`.
