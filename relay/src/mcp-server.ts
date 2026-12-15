import { McpServer } from '@modelcontextprotocol/server';
import { z } from 'zod';
import type { Env } from './relay-session';

export function createSpikeMcpServer(env: Env, userId: string): McpServer {
  const server = new McpServer({
    name: 'open-campus-relay-spike',
    version: '0.1.0',
  });

  server.registerTool(
    'ping_extension',
    {
      description: 'Verify end-to-end relay round trip to the connected OpenCampus Chrome extension.',
      inputSchema: {
        message: z.string().max(200).optional().describe('Optional echo message'),
      },
    },
    async ({ message }) => {
      const stub = env.RELAY_SESSION.get(env.RELAY_SESSION.idFromName(userId));
      const outcome = await stub.callTool('ping_extension', { message: message ?? '' });
      if (!outcome.ok) {
        return {
          isError: true,
          content: [{ type: 'text', text: outcome.error }],
        };
      }
      return {
        content: [{ type: 'text', text: outcome.resultJson }],
      };
    },
  );

  return server;
}
