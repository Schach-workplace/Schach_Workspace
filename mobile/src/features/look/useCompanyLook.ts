import { useWorkspace } from "../shell/WorkspaceProvider";
import { lookOf, type CompanyLook } from "./companyLook";

/** The look of the company that is open now. */
export function useCompanyLook(): CompanyLook {
  const { session, company } = useWorkspace();
  return lookOf(session?.companies.find(({ id }) => id === company) ?? {});
}
