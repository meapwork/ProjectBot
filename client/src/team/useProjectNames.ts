import { compareNames } from '../../../shared/names';
import { useEffect, useState } from 'react';
import { api } from '../api';

/** The projects to choose from, by name; null while they load. */
export function useProjectNames(wanted: boolean): { id: number; name: string }[] | null {
  const [projects, setProjects] = useState<{ id: number; name: string }[] | null>(null);
  useEffect(() => {
    if (!wanted) return;
    api.listProjects().then(
      (list) =>
        setProjects(
          list.map(({ id, name }) => ({ id, name })).sort((a, b) => compareNames(a.name, b.name)),
        ),
      () => setProjects([]),
    );
  }, [wanted]);
  return projects;
}
