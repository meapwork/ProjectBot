import { z } from 'zod';
import { BODY_CHARS, type TeamService } from './service.js';

// The messaging tools an agent's CLI gets (server/boardMcp.ts). Who is calling comes from the
// session's own grant. Only a link set by the owner opens a destination outside its project.

const text = { type: 'string', minLength: 1, maxLength: BODY_CHARS };
const schema = (properties: object, required: string[] = []) => ({
  type: 'object',
  properties,
  required,
  additionalProperties: false,
});

export const TEAM_TOOLS = [
  {
    name: 'list_agents',
    description:
      'The agents of this project, their threads and status, and who you are. When the owner links other projects, linked lists the names, projects and exact addresses you may message there.',
    inputSchema: schema({}),
  },
  {
    name: 'send_message',
    description:
      'Send work, a question or news. Use names from list_agents in `to`. "Forge" is a local main thread, "Forge / Pricing page" a local side thread. For another project use only an exact linked address from list_agents. Include the goal, facts and what a good answer has. With expectsReply (the default) finish your turn after sending. The answers start a new turn here, together when you asked several at once. Use expectsReply false for news. Give newThreadTitle to start separate work with one local agent.',
    inputSchema: schema(
      {
        to: { type: 'array', items: { type: 'string' }, minItems: 1, maxItems: 8 },
        text,
        expectsReply: { type: 'boolean' },
        newThreadTitle: { type: 'string', minLength: 1, maxLength: 60 },
      },
      ['to', 'text'],
    ),
  },
  {
    name: 'reply_message',
    description:
      'Answer a request from another agent before your turn ends. Without it, the last thing you write this turn is the answer. One answer per request.',
    inputSchema: schema({ messageId: { type: 'integer' }, text }, ['messageId', 'text']),
  },
  {
    name: 'check_messages',
    description:
      'What you sent today and how far it got, answers that wait for you, and messages in your queue. Not for waiting: answers arrive by themselves.',
    inputSchema: schema({}),
  },
  {
    name: 'read_conversation',
    description:
      'Read the newest part of another conversation in this project when the owner allows it. Linked addresses cannot read chats. To know what an agent thinks, ask it with send_message.',
    inputSchema: schema({ from: { type: 'string', minLength: 1, maxLength: 160 } }, ['from']),
  },
  {
    name: 'find_in_chats',
    description:
      'Look up what was said earlier, also long ago or before you started over. Give `words` that were said, few and exact: every one must match the message and its attached file names and MIME types together, or the reply and its tool categories (such as command, web search, tool failed or tool succeeded). Or give `messageId` of something found to read it in full with what was said around it. It also finds what you did yourself, by words of a command, a file or an error (`yourSteps`): before you try something that may have failed before, look. You see your own chats, those of other agents only when the owner allows it, and in a channel only that channel.',
    inputSchema: schema({
      words: { type: 'string', minLength: 1, maxLength: 200 },
      messageId: { type: 'integer' },
    }),
  },
  {
    name: 'read_usage',
    description:
      'How much is left of the plan of every AI login on this computer, and when each limit resets. Only reads. For when the owner asks about it, or before you start on or hand out something long.',
    inputSchema: schema({}),
  },
  {
    name: 'cancel_message',
    description: 'Withdraw a message of yours that no agent has started on.',
    inputSchema: schema({ messageId: { type: 'integer' } }, ['messageId']),
  },
];
export const TEAM_TOOL_NAMES = new Set(TEAM_TOOLS.map((t) => t.name));

const body = z.string().trim().min(1).max(BODY_CHARS);
const sendArgs = z
  .object({
    // One name alone is a common way to call it.
    to: z.preprocess(
      (v) => (typeof v === 'string' ? [v] : v),
      z.array(z.string().trim().min(1).max(160)).min(1).max(8),
    ),
    text: body,
    expectsReply: z.boolean().default(true),
    newThreadTitle: z
      .string()
      .trim()
      .min(1)
      .max(60)
      .refine((t) => !t.includes('/'), 'A thread title cannot contain "/"')
      .optional(),
  })
  .strict();
const replyArgs = z.object({ messageId: z.number().int(), text: body }).strict();
const readArgs = z.object({ from: z.string().trim().min(1).max(160) }).strict();
const findArgs = z
  .object({
    words: z.string().trim().min(1).max(200).optional(),
    messageId: z.number().int().optional(),
  })
  .strict()
  .refine((a) => (a.words === undefined) !== (a.messageId === undefined), {
    message: 'Give words, or the messageId of something found',
  });
const idArgs = z.object({ messageId: z.number().int() }).strict();

export function callTeamTool(
  team: TeamService,
  sessionId: number,
  name: string,
  args: Record<string, unknown>,
): unknown {
  switch (name) {
    case 'list_agents':
      return team.rosterAsAgent(sessionId);
    case 'send_message': {
      const { newThreadTitle, ...input } = sendArgs.parse(args);
      return team.sendAsAgent(sessionId, {
        ...input,
        to: [...new Set(input.to)],
        ...(newThreadTitle ? { newThreadTitle } : {}),
      });
    }
    case 'reply_message': {
      const { messageId, text } = replyArgs.parse(args);
      return team.replyAsAgent(sessionId, messageId, text);
    }
    case 'check_messages':
      return team.checkAsAgent(sessionId);
    case 'read_conversation':
      return team.readAsAgent(sessionId, readArgs.parse(args).from);
    case 'find_in_chats': {
      const { words, messageId } = findArgs.parse(args);
      return words ? team.findAsAgent(sessionId, words) : team.aroundAsAgent(sessionId, messageId!);
    }
    case 'read_usage':
      return team.usageAsAgent(sessionId);
    case 'cancel_message':
      return team.cancelAsAgent(sessionId, idArgs.parse(args).messageId);
    default:
      throw new Error(`Unknown tool ${name}`);
  }
}
