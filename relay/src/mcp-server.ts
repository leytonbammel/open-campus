import { McpServer } from '@modelcontextprotocol/server';
import { z } from 'zod';
import type { Env } from './relay-session';

const numericIdSchema = z.union([
  z.string().regex(/^\d{1,20}$/, 'Expected a positive numeric ID'),
  z.number().int().positive(),
]);

const originSchema = z
  .string()
  .url()
  .max(200)
  .optional()
  .describe('Optional Canvas origin (must be one of the known sites in OpenCampus)');

const cursorSchema = z.string().max(64).optional().describe('Pagination cursor from a previous call');

const READ_ONLY_ANNOTATIONS = {
  readOnlyHint: true,
  destructiveHint: false,
  idempotentHint: true,
  openWorldHint: false,
} as const;

export function createRelayMcpServer(env: Env, userId: string): McpServer {
  const server = new McpServer({
    name: 'open-campus-canvas',
    version: '0.1.0',
  });

  const forward = async (
    name: string,
    args: Record<string, unknown>,
    timeoutMs?: number,
  ): Promise<{ isError?: true; content: Array<{ type: 'text'; text: string }> }> => {
    const stub = env.RELAY_SESSION.get(env.RELAY_SESSION.idFromName(userId));
    const outcome = await stub.callTool(name, args, timeoutMs);
    if (!outcome.ok) {
      return {
        isError: true,
        content: [{ type: 'text', text: outcome.error }],
      };
    }
    return {
      content: [{ type: 'text', text: outcome.resultJson }],
    };
  };

  server.registerTool(
    'list_courses',
    {
      description: 'List active Canvas courses allowed in OpenCampus AI access.',
      inputSchema: {
        origin: originSchema,
        cursor: cursorSchema,
        limit: z.number().int().min(1).max(50).optional(),
      },
      annotations: READ_ONLY_ANNOTATIONS,
    },
    (args) => forward('list_courses', args),
  );

  server.registerTool(
    'get_course_syllabus',
    {
      description: 'Get the syllabus text for an allowed Canvas course.',
      inputSchema: {
        course_id: numericIdSchema.describe('Canvas course ID'),
        origin: originSchema,
      },
      annotations: READ_ONLY_ANNOTATIONS,
    },
    (args) => forward('get_course_syllabus', args),
  );

  server.registerTool(
    'list_assignments',
    {
      description: 'List published assignments and submission status for an allowed Canvas course.',
      inputSchema: {
        course_id: numericIdSchema.describe('Canvas course ID'),
        bucket: z
          .enum(['past', 'overdue', 'undated', 'ungraded', 'unsubmitted', 'upcoming', 'future'])
          .optional(),
        origin: originSchema,
        cursor: cursorSchema,
        limit: z.number().int().min(1).max(50).optional(),
      },
      annotations: READ_ONLY_ANNOTATIONS,
    },
    (args) => forward('list_assignments', args),
  );

  server.registerTool(
    'get_assignment',
    {
      description:
        'Get full details for one assignment in an allowed course: readable instructions, due date, rubric, and submission status.',
      inputSchema: {
        course_id: numericIdSchema.describe('Canvas course ID'),
        assignment_id: numericIdSchema.describe('Canvas assignment ID'),
        origin: originSchema,
      },
      annotations: READ_ONLY_ANNOTATIONS,
    },
    (args) => forward('get_assignment', args),
  );

  server.registerTool(
    'list_modules',
    {
      description: 'List course modules and their items (including file content_ids) for an allowed course.',
      inputSchema: {
        course_id: numericIdSchema.describe('Canvas course ID'),
        origin: originSchema,
        cursor: cursorSchema,
        limit: z.number().int().min(1).max(30).optional(),
      },
      annotations: READ_ONLY_ANNOTATIONS,
    },
    (args) => forward('list_modules', args),
  );

  server.registerTool(
    'list_course_files',
    {
      description: 'List files in an allowed Canvas course, with optional search filter.',
      inputSchema: {
        course_id: numericIdSchema.describe('Canvas course ID'),
        search: z.string().max(100).optional().describe('Optional filename search term'),
        origin: originSchema,
        cursor: cursorSchema,
        limit: z.number().int().min(1).max(50).optional(),
      },
      annotations: READ_ONLY_ANNOTATIONS,
    },
    (args) => forward('list_course_files', args),
  );

  server.registerTool(
    'read_file',
    {
      description:
        'Extract readable text from a PDF, PPTX, DOCX, HTML, or plain-text file in an allowed Canvas course (size-capped, paginated by character offset).',
      inputSchema: {
        course_id: numericIdSchema.describe('Canvas course ID'),
        file_id: numericIdSchema.describe('Canvas file ID'),
        offset: z.number().int().min(0).max(5_000_000).optional(),
        max_chars: z.number().int().min(1).max(50_000).optional(),
        origin: originSchema,
      },
      annotations: READ_ONLY_ANNOTATIONS,
    },
    (args) => forward('read_file', args, 30_000),
  );

  server.registerTool(
    'list_announcements',
    {
      description: 'List recent course announcements for one allowed course or all allowed courses.',
      inputSchema: {
        course_id: numericIdSchema.optional().describe('Optional Canvas course ID'),
        days: z.number().int().min(1).max(180).optional().describe('Lookback window in days (default 30)'),
        origin: originSchema,
        cursor: cursorSchema,
        limit: z.number().int().min(1).max(30).optional(),
      },
      annotations: READ_ONLY_ANNOTATIONS,
    },
    (args) => forward('list_announcements', args),
  );

  server.registerTool(
    'list_discussions',
    {
      description: 'List discussion topics in an allowed Canvas course.',
      inputSchema: {
        course_id: numericIdSchema.describe('Canvas course ID'),
        origin: originSchema,
        cursor: cursorSchema,
        limit: z.number().int().min(1).max(30).optional(),
      },
      annotations: READ_ONLY_ANNOTATIONS,
    },
    (args) => forward('list_discussions', args),
  );

  server.registerTool(
    'get_grades',
    {
      description:
        'Get current grades across all allowed courses, or detailed weighted assignment groups and scores for one allowed course.',
      inputSchema: {
        course_id: numericIdSchema.optional().describe('Optional Canvas course ID for detailed breakdown'),
        origin: originSchema,
      },
      annotations: READ_ONLY_ANNOTATIONS,
    },
    (args) => forward('get_grades', args),
  );

  server.registerTool(
    'get_upcoming',
    {
      description: 'Get upcoming and missing Canvas planner items across allowed courses.',
      inputSchema: {
        days_ahead: z.number().int().min(1).max(60).optional().describe('Days ahead (default 14)'),
        days_back: z.number().int().min(0).max(30).optional().describe('Days back (default 7)'),
        origin: originSchema,
        cursor: cursorSchema,
        limit: z.number().int().min(1).max(50).optional(),
      },
      annotations: READ_ONLY_ANNOTATIONS,
    },
    (args) => forward('get_upcoming', args),
  );

  return server;
}
