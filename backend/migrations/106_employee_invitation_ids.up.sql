ALTER TABLE company_invitations ADD COLUMN employee_id varchar(64) NOT NULL DEFAULT '';
ALTER TABLE company_invitations ADD COLUMN employee_name varchar(120) NOT NULL DEFAULT '';
CREATE UNIQUE INDEX invitation_employee_id ON company_invitations (employee_id) WHERE employee_id <> '' AND status = 'pending';
