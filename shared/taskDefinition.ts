/** Apply alongside task write permissions. Assignees can edit tasks they created. */
export function canEditTaskDefinition(
  actorId: string | undefined,
  task: { ownerId: string; createdBy?: string } | undefined,
): boolean {
  return !!actorId && !!task && (task.ownerId !== actorId || task.createdBy === actorId);
}
