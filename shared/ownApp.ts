/** ProjectBot's own registration with a vendor, so that nobody has to make one (docs/OWN-APP.md). */
export interface OwnApp {
  /** Public: it only names the app on the vendor's sign-in page. */
  clientId: string;
  /** Who signs people in for it. The client is used with nobody else. */
  issuer: string;
  /** Where a code becomes a sign-in when the vendor wants a secret for that: the secret is kept there and
   *  never in the app. Null: the vendor takes this app as it is. */
  exchange: string | null;
  /** All the vendor checked this app for. A sign-in with it can ask for nothing else. */
  scopes: string[];
  /** For a vendor that returns to one fixed https address only: the page that hands the answer on to this
   *  computer. Without it the vendor returns to this computer itself. */
  back?: string;
}

/** ProjectBot's place on the web: what a vendor shows people about the app, and the exchange. */
export const HOME = 'https://projectbot.me';

/** The page that hands a vendor's answer on to this computer, for a vendor that returns to one fixed address. */
export const BACK_PAGE = `${HOME}/oauth/back`;
/**
 * What ProjectBot is called at a vendor that registers nobody and reads about an app at its address instead
 * (ElevenLabs, Tableau). The page says the name and `BACK_PAGE`, and holds no secret.
 */
export const CLIENT_PAGE = `${HOME}/oauth/client.json`;

const google = (...names: string[]) => names.map((n) => `https://www.googleapis.com/auth/${n}`);

/**
 * By the `key` of a setup in shared/toolCatalog.ts. One with an empty client ID does not exist yet, and the
 * owner is asked for a client of their own as before.
 */
const GOOGLE = {
  clientId: '648566538128-ab0a8ofdlk9c2t2g914sssjjesm9ia8j.apps.googleusercontent.com',
  issuer: 'https://accounts.google.com',
  exchange: `${HOME}/oauth/google/token`,
};

export const OWN_APPS: Record<string, OwnApp> = {
  google: {
    ...GOOGLE,
    scopes: google(
      'gmail.readonly',
      'gmail.compose',
      'calendar.calendarlist.readonly',
      'calendar.events.freebusy',
      'calendar.events',
      'drive.readonly',
      'drive.file',
      'documents',
      'spreadsheets',
      'presentations',
      'tasks',
      'contacts.readonly',
    ),
  },
  // The same registration: Google checks one app for all its rights.
  'google-analytics': { ...GOOGLE, scopes: google('analytics.readonly') },
  asana: {
    clientId: '1221850168005312',
    issuer: 'https://app.asana.com',
    exchange: `${HOME}/oauth/asana/token`,
    back: BACK_PAGE,
    scopes: ['default'],
  },
  hubspot: {
    clientId: '3285b76a-3565-4286-b3c6-026b5a7b7165',
    issuer: 'https://mcp.hubspot.com',
    exchange: `${HOME}/oauth/hubspot/token`,
    back: BACK_PAGE,
    scopes: [],
  },
};

export const ownApp = (key: string | undefined): OwnApp | null => {
  const app = key ? OWN_APPS[key] : undefined;
  return app?.clientId ? app : null;
};
