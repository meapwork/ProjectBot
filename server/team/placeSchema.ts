/** Where the owner has a bot in the list: 'pinned', 'hidden', or NULL. */
export const PLACE_SCHEMA = `
  ALTER TABLE team_agents ADD COLUMN place TEXT CHECK (place IN ('pinned', 'hidden'));
`;
/** Its own order. Without one it is the bot's number, so a new bot comes last. */
export const ORDER_SCHEMA = 'ALTER TABLE team_agents ADD COLUMN position INTEGER;';
