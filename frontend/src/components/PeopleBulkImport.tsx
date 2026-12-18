import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { useState } from 'react';
import {
  peopleImportEmployeeActions as employeeActions,
  peopleImportMaxBytes,
  peopleImportTemplates as templates,
  type PeopleImportPreview as ImportPreview,
  type PeopleImportResult as ImportResult,
} from '../../../shared/people/bulkImport';
import { workspaceRoleLabels } from '../../../shared/workspaceNavigation';
import { ApiError, request } from '../data/api';
import { usePeopleMutation, usePeopleResult } from '../data/people';
import { useWorkspace } from '../store';
import { downloadText, ErrorMessage, Field, Modal } from './UI';

export default function PeopleBulkImport({ onClose }: { onClose: () => void }) {
  const workspace = useWorkspace();
  const action = usePeopleMutation('people-bulk-import');
  const [departments, setDepartments] = useState<File>();
  const [employees, setEmployees] = useState<File>();
  const [review, setReview] = useState<{ preview: ImportPreview; files: Record<string, string> }>();
  const [result, setResult] = usePeopleResult<ImportResult>();
  const [reading, setReading] = useState(false);
  const [error, setError] = useState('');
  const unknown = action.attempt?.state === 'unknown';
  const busy = reading || action.busy;
  const preview = review?.preview;
  const createCount = preview?.departments.filter((row) => !row.existingId).length ?? 0;
  const inviteCount =
    preview?.employees.filter((row) => row.action === 'invite' || row.action === 'replace_invite')
      .length ?? 0;
  const assignCount =
    preview?.employees.filter(
      (row) => row.action === 'assign_id' || row.action === 'assign_invitation_id',
    ).length ?? 0;
  const isWorkbook = !!employees?.name.toLowerCase().endsWith('.xlsx');

  function clearReview() {
    setReview(undefined);
    setError('');
  }

  async function inspect() {
    clearReview();
    setReading(true);
    try {
      if ((departments?.size ?? 0) + (employees?.size ?? 0) > peopleImportMaxBytes)
        throw Error('The combined CSV files must be no larger than 256 KiB.');
      if (isWorkbook && departments)
        throw Error('Upload the staff Excel workbook separately from CSV files.');
      const decoder = new TextDecoder('utf-8', { fatal: true });
      const files: Record<string, string> =
        isWorkbook && employees
          ? {
              staffWorkbook: btoa(
                Array.from(new Uint8Array(await employees.arrayBuffer()), (byte) =>
                  String.fromCharCode(byte),
                ).join(''),
              ),
            }
          : {
              departmentsCsv: departments ? decoder.decode(await departments.arrayBuffer()) : '',
              employeesCsv: employees ? decoder.decode(await employees.arrayBuffer()) : '',
            };
      const preview = await request<ImportPreview>(
        `/companies/${encodeURIComponent(workspace.companyId)}/people/import/preview`,
        { method: 'POST', body: files },
      );
      setReview({ preview, files });
    } catch (e) {
      setError(
        e instanceof TypeError
          ? isWorkbook
            ? 'Upload a readable Excel (.xlsx) staff workbook.'
            : 'Save the files as UTF-8 CSV and try again.'
          : (e as Error).message,
      );
    } finally {
      setReading(false);
    }
  }

  async function apply() {
    const payload =
      action.attempt?.payload ??
      (preview?.previewKey && review
        ? { ...review.files, previewKey: preview.previewKey }
        : undefined);
    if (!payload) return;
    setError('');
    try {
      await action.execute<ImportResult>('/people/import/apply', payload, 'POST', (saved) => {
        setResult(saved);
        setReview(undefined);
        setDepartments(undefined);
        setEmployees(undefined);
      });
    } catch (e) {
      if (e instanceof ApiError && e.status >= 400 && e.status < 500) {
        action.abandon();
        if (e.code === 'people_import_stale' || e.code === 'version_conflict') setReview(undefined);
      }
      setError((e as Error).message);
    }
  }

  return (
    <Modal
      open
      wide
      title="Bulk import"
      description="Upload a staff workbook or CSV files. Review departments, employees and invitations before confirming."
      onClose={() => {
        if (!action.busy) onClose();
      }}
    >
      <div className="entity-form people-form">
        {result ? (
          <>
            <p role="status">
              Import complete. Departments created: {result.departmentsCreated}. Employee
              invitations queued: {result.invitationsQueued}.
              {result.employeeIdsAssigned !== undefined &&
                ` Employee IDs assigned: ${result.employeeIdsAssigned}.`}
            </p>
            <div className="form-actions">
              <Button
                variant="default"
                size="workspace"
                type="button"
                className="button button-primary"
                onClick={onClose}
              >
                Done
              </Button>
            </div>
          </>
        ) : (
          <>
            {unknown ? (
              <p role="status">
                The import result is unknown. Retry the same submission to check its outcome.
              </p>
            ) : (
              <>
                <div className="people-import-files">
                  <div>
                    <Field label="Departments CSV">
                      <Input
                        type="file"
                        accept=".csv,text/csv"
                        disabled={busy}
                        onChange={(event) => {
                          setDepartments(event.target.files?.[0]);
                          clearReview();
                        }}
                      />
                    </Field>
                    <Button
                      variant="secondary"
                      size="workspace"
                      type="button"
                      className="button button-secondary"
                      onClick={() => downloadText('departments.csv', templates.departments)}
                    >
                      Download departments template
                    </Button>
                  </div>
                  <div>
                    <Field label="Employees CSV or staff Excel workbook">
                      <Input
                        type="file"
                        accept=".csv,text/csv,.xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
                        disabled={busy}
                        onChange={(event) => {
                          setEmployees(event.target.files?.[0]);
                          clearReview();
                        }}
                      />
                    </Field>
                    <Button
                      variant="secondary"
                      size="workspace"
                      type="button"
                      className="button button-secondary"
                      onClick={() => downloadText('employees.csv', templates.employees)}
                    >
                      Download employees template
                    </Button>
                  </div>
                </div>
                <p className="muted">
                  Use UTF-8 CSV with up to 200 rows in total. A blank role uses Member and a blank
                  weekly capacity uses 40 hours. Employees join after accepting an email invitation.
                </p>
                <p className="muted">
                  Upload a single staff Excel (.xlsx) workbook using ID, Name, Email, Department and
                  Designation. Missing departments are created automatically for new employees, who
                  receive an email invitation and their employee ID after confirmation. Existing
                  members receive their employee ID. Pending CSV invitations without an employee ID
                  receive the staff details and keep their existing invitation link. A valid email
                  is required for new employees.
                </p>
                {preview && (
                  <section
                    aria-label="Import preview"
                    className="people-import-review"
                    tabIndex={0}
                  >
                    <h3>Import preview</h3>
                    {preview.issues.length > 0 && (
                      <ul aria-label="Rows to correct">
                        {preview.issues.map((issue, index) => (
                          <li key={index}>
                            <strong>
                              {issue.file === 'departments' ? 'Departments' : 'Employees'} row{' '}
                              {issue.row}
                            </strong>
                            <span>{issue.message}</span>
                          </li>
                        ))}
                      </ul>
                    )}
                    {(createCount > 0 || inviteCount > 0 || assignCount > 0) && (
                      <p role="status">
                        Departments to create: {createCount}. Invitations to queue: {inviteCount}.
                        {` Employee IDs to assign: ${assignCount}.`}
                      </p>
                    )}
                    {preview.previewKey && createCount + inviteCount + assignCount === 0 && (
                      <p role="status">
                        There are no new departments, invitations or employee IDs in these files.
                      </p>
                    )}
                    {preview.departments.length > 0 && (
                      <ul aria-label="Departments in this import">
                        {preview.departments.map((row) => (
                          <li key={row.row}>
                            <strong>{row.name}</strong>
                            <span>
                              {row.existingId
                                ? 'Use existing department'
                                : `Create department · ${row.color}`}
                              {!row.existingId && row.description && ` · ${row.description}`}
                            </span>
                          </li>
                        ))}
                      </ul>
                    )}
                    {preview.employees.length > 0 && (
                      <ul aria-label="Employees in this import">
                        {preview.employees.map((row) => (
                          <li key={row.row}>
                            <strong>{row.name ? `${row.name} · ${row.email}` : row.email}</strong>
                            <span>{employeeActions[row.action]}</span>
                            {row.employeeId && (
                              <span>
                                Employee ID:{' '}
                                {row.previousEmployeeId && row.previousEmployeeId !== row.employeeId
                                  ? `${row.previousEmployeeId} → `
                                  : ''}
                                {row.employeeId}
                              </span>
                            )}
                            {(row.action === 'invite' ||
                              row.action === 'replace_invite' ||
                              row.action === 'assign_invitation_id' ||
                              (row.action === 'pending' && row.employeeId)) && (
                              <span>
                                {workspaceRoleLabels[row.role]} ·{' '}
                                {row.department || 'No department'} · {row.capacity} hours/week
                                {row.title && ` · ${row.title}`}
                              </span>
                            )}
                          </li>
                        ))}
                      </ul>
                    )}
                  </section>
                )}
              </>
            )}
            <ErrorMessage error={error} />
            <div className="form-actions">
              {!unknown && (
                <Button
                  variant="secondary"
                  size="workspace"
                  type="button"
                  className="button button-secondary"
                  disabled={busy || workspace.authorizing || (!departments && !employees)}
                  onClick={() => void inspect()}
                >
                  {reading ? 'Reviewing…' : 'Preview import'}
                </Button>
              )}
              {(unknown ||
                (preview?.previewKey && createCount + inviteCount + assignCount > 0)) && (
                <Button
                  variant="default"
                  size="workspace"
                  type="button"
                  className="button button-primary"
                  disabled={busy || workspace.authorizing}
                  onClick={() => void apply()}
                >
                  {action.busy ? 'Saving…' : unknown ? 'Retry import' : 'Confirm import'}
                </Button>
              )}
            </div>
          </>
        )}
      </div>
    </Modal>
  );
}
