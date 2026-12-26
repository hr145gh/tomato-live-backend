import { swaggerUI } from '@hono/swagger-ui';
import { errorHandler } from './lib/errors.js';
import { createRouter } from './lib/router.js';
import { timingMiddleware } from './lib/timing.js';
import { evalRoutes } from './modules/eval/routes.js';
import { orderRoutes } from './modules/orders/routes.js';
import { paymentRoutes } from './modules/payments/routes.js';
import { riderRoutes } from './modules/riders/routes.js';
import { trackingRoutes } from './modules/tracking/routes.js';
import { supportRoutes } from './modules/support/routes.js';

export const app = createRouter();
app.use('*', timingMiddleware);
app.onError(errorHandler);
app.get('/api/health', (context) => context.json({ status: 'ok' }));
app.route('/', evalRoutes);
app.route('/', orderRoutes);
app.route('/', paymentRoutes);
app.route('/', riderRoutes);
app.route('/', trackingRoutes);
app.route('/', supportRoutes);
app.get('/', (context) => context.redirect('/docs', 302));
app.doc('/openapi.json', {
  openapi: '3.0.0',
  info: { title: 'Tomato Live API', version: '1.0.0' },
});
app.get('/docs', swaggerUI({ url: '/openapi.json' }));

export default app;
