export type Project = {
  id: string;
  name: string;
  directory: string;
  revision: number;
  archived: boolean;
  updated: string;
};
export type ProjectChoice = {
  projectId: string;
  revision?: number;
  worktree?: string;
  subdirectory?: string;
};
export const workspaceModes = ['isolated', 'read', 'write', 'native'] as const;
export type WorkspaceMode = (typeof workspaceModes)[number];
export type WorkspaceChoice = {
  mode: WorkspaceMode;
  project?: ProjectChoice;
  extraProjects?: ProjectChoice[];
  permissionProfile?: string;
};
export type ProjectBinding = {
  id: string;
  revision: number;
  name: string;
  root: string;
  worktree: string;
  subdirectory: string;
  directory: string;
};
export type TaskWorkspace = {
  mode: WorkspaceMode;
  binding?: ProjectBinding;
  additional?: ProjectBinding[];
  permissionProfile?: string;
};
export type Worktree = {
  directory: string;
  branch: string | null;
  head: string | null;
  available: boolean;
};
export type FolderEntry = { directory: string; name: string };
