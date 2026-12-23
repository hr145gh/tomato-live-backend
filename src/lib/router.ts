import { OpenAPIHono } from '@hono/zod-openapi';
import type { Env } from 'hono';
import { AppError } from './errors.js';

export function createRouter<E extends Env = Env>() {
  return new OpenAPIHono<E>({
    defaultHook: (result) => {
      if (!result.success) {
        throw new AppError('VALIDATION_ERROR', 'Invalid request', 400, {
          fields: result.error.issues.map((issue) => ({
            path: issue.path.join('.'),
            message: issue.message,
          })),
        });
      }
    },
  });
}
