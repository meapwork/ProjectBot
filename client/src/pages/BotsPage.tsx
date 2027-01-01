import { usePageTitle } from '../components/usePageTitle';
import { TeamPanel } from '../team/TeamPanel';

/** Every project's bots in one place. Inside a project the same workspace shows only its own. */
export function BotsPage() {
  usePageTitle('Bots');
  return (
    <main className="page is-chat bots-page">
      <h1 className="sr-only">Bots</h1>
      <TeamPanel projectId={null} visible />
    </main>
  );
}
