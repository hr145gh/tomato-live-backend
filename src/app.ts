import { OpenAPIHono } from '@hono/zod-openapi';
import { swaggerUI } from '@hono/swagger-ui';
import { errorHandler } from './lib/errors.js';
import { evalRoutes } from './modules/eval/routes.js';
import { spikeRoutes } from './modules/spike/routes.js';

export const app = new OpenAPIHono();
app.onError(errorHandler);
app.get('/api/health', (context) => context.json({ status: 'ok' }));
app.route('/', evalRoutes);
app.route('/', spikeRoutes);
app.doc('/openapi.json', { openapi: '3.0.0', info: { title: 'Tomato Live API', version: '1.0.0' } });
app.get('/docs', swaggerUI({ url: '/openapi.json' }));

export default app;
