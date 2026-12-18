ALTER TABLE memberships ADD COLUMN employee_id varchar(64) NOT NULL DEFAULT '';
CREATE UNIQUE INDEX membership_employee_id ON memberships (employee_id) WHERE employee_id <> '';
