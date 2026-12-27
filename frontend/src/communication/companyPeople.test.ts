import { describe, expect, it } from 'vitest';
import { registerCompanyPeopleCases } from '../../../shared/communication/companyPeople.cases';

describe('all colleagues (web)', () => registerCompanyPeopleCases(it, expect));
