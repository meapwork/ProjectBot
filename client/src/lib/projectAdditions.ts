import { api } from '../api';
import { useEffect, useState, type Dispatch, type SetStateAction } from 'react';
import type { ProjectSummary } from '../../../shared/types';

type Listener = (added: ProjectSummary[]) => void;
const listeners = new Set<Listener>();

export function projectsAdded(added: ProjectSummary[]) {
  for (const notify of listeners) notify(added);
}

// Render the saved rows immediately. A new revision also restarts the list read
// so that scans are picked up and a pending older response cannot undo the add.
export function useProjectAdditions(
  setProjects: Dispatch<SetStateAction<ProjectSummary[] | null>>,
) {
  const [revision, setRevision] = useState(0);
  useEffect(() => {
    const notify: Listener = (added) => {
      setProjects((previous) => {
        const rows = new Map(previous?.map((p) => [p.id, p]));
        for (const project of added) rows.set(project.id, project);
        return [...rows.values()];
      });
      setRevision((n) => n + 1);
    };
    listeners.add(notify);
    return () => {
      listeners.delete(notify);
    };
  }, [setProjects]);
  return revision;
}

export function useProjectChoices() {
  const [projects, setProjects] = useState<ProjectSummary[] | null>(null);
  const revision = useProjectAdditions(setProjects);
  useEffect(() => {
    let active = true;
    api.listProjects().then(
      (rows) => active && setProjects(rows),
      () => undefined,
    );
    return () => {
      active = false;
    };
  }, [revision]);
  return projects ?? [];
}
