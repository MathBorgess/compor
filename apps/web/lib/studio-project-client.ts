import * as z from './schema.ts';

export const projectSchema = z.object({
  id: z.string(),
  title: z.string(),
  revision: z.optional(z.number()),
  created_at: z.optional(z.string()),
});
export const projectsSchema = z.object({ projects: z.array(projectSchema) });
export const projectResponseSchema = z.object({ project: projectSchema });
export type Project = z.infer<typeof projectSchema>;

const renamedProjectSchema = z.extend(projectResponseSchema, { status: z.literal('renamed') });
const deletedProjectSchema = z.discriminatedUnion('status', [
  z.strictObject({ status: z.literal('deleted'), projectId: z.string() }),
  z.strictObject({ status: z.literal('pending') }),
]);

type ProjectRevision = { projectId: string; expectedRevision: number };

function mutateProject(method: 'POST' | 'PATCH' | 'DELETE', body: object, signal?: AbortSignal) {
  return fetch('/api/projects', {
    method,
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
    ...(signal ? { signal } : {}),
  });
}

export async function listStudioProjects() {
  const response = await fetch('/api/projects', { cache: 'no-store', signal: AbortSignal.timeout(15000) });
  if (!response.ok) throw Error();
  return projectsSchema.parse(await response.json()).projects;
}

export async function createStudioProject(title: string) {
  const response = await mutateProject('POST', { title });
  if (!response.ok) throw Error();
  return projectResponseSchema.parse(await response.json()).project;
}

export async function deleteStudioProject(input: ProjectRevision, isCurrent: () => boolean) {
  const response = await mutateProject('DELETE', input, AbortSignal.timeout(15000));
  if (!isCurrent()) return null;
  const result = deletedProjectSchema.safeParse(await response.json());
  if (!isCurrent()) return null;
  if (response.status === 409 && result.success && result.data.status === 'pending') return 'pending';
  if (!response.ok || !result.success || result.data.status !== 'deleted' || result.data.projectId !== input.projectId) {
    throw Error('unconfirmed');
  }
  return 'deleted';
}

export async function renameStudioProject(input: ProjectRevision & { title: string }) {
  const response = await mutateProject('PATCH', input);
  const parsed = renamedProjectSchema.safeParse(await response.json());
  return response.ok && parsed.success ? parsed.data.project : null;
}
