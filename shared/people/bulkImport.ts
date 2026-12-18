export const peopleImportMaxBytes = 256 * 1024;

export const peopleImportTemplates = {
  departments: "department_name,description,color\r\n",
  employees: "email,department_name,role,title,weekly_capacity\r\n",
};

export type PeopleImportFile = keyof typeof peopleImportTemplates;

export const peopleImportEmployeeActions = {
  invite: "Queue invitation",
  replace_invite: "Replace and resend invitation",
  member: "Already in Workspace",
  rejoin: "Rejoin from People",
  pending: "Already invited",
  expired: "Expired invitation. Resend from People.",
  assign_id: "Assign employee ID",
  assign_invitation_id: "Assign employee ID to existing invitation",
};

export interface PeopleImportPreview {
  previewKey?: string;
  issues: { file: PeopleImportFile; row: number; message: string }[];
  departments: {
    row: number;
    name: string;
    description: string;
    color: string;
    existingId?: string;
  }[];
  employees: {
    row: number;
    email: string;
    name?: string;
    employeeId?: string;
    previousEmployeeId?: string;
    department: string;
    role: string;
    title: string;
    capacity: number;
    action: keyof typeof peopleImportEmployeeActions;
  }[];
}

export interface PeopleImportResult {
  departmentsCreated: number;
  invitationsQueued: number;
  employeeIdsAssigned?: number;
}
