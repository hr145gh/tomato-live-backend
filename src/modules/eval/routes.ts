import { createRoute, OpenAPIHono } from '@hono/zod-openapi';
import { config } from '../../config.js';
import { actorsRequestSchema, actorsResponseSchema } from './schema.js';
import { createActors } from './service.js';

const actorsRoute = createRoute({
  method: 'post', path: '/api/eval/actors', tags: ['Eval'], summary: 'Create evaluation actors',
  request: { body: { content: { 'application/json': { schema: actorsRequestSchema } }, required: true } },
  responses: { 200: { description: 'Created actors', content: { 'application/json': { schema: actorsResponseSchema } } }, 404: { description: 'Evaluation hook disabled' } },
});

export const evalRoutes = new OpenAPIHono();
evalRoutes.openapi(actorsRoute, async (context) => {
  if (!config.ENABLE_EVAL) return context.json({ error: { code: 'NOT_FOUND', message: 'Not found', details: null } }, 404);
  return context.json(await createActors(context.req.valid('json')), 200);
});
