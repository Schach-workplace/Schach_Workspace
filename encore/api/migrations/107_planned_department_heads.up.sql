ALTER TABLE departments ADD COLUMN planned_head_employee_id varchar(64) NOT NULL DEFAULT '';
ALTER TABLE departments ADD COLUMN planned_head_invitation_id varchar(80) NOT NULL DEFAULT '';
CREATE UNIQUE INDEX department_planned_head_employee_id ON departments(company_id, planned_head_employee_id) WHERE planned_head_employee_id <> '';
