import { describe, expect, it } from "vitest";
import { registerCompanyPeopleCases } from "../../shared/communication/companyPeople.cases";

describe("all colleagues (app)", () => registerCompanyPeopleCases(it, expect));
