// Connect 2.0 T039 on mobile: the shared call permission cases.
import { describe, expect, it } from "vitest";
import { registerCallPermissionCases } from "../../shared/communication/callPermissions.cases";

describe("shared call permission cases (mobile)", () => registerCallPermissionCases(it, expect));
