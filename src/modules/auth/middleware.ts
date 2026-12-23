import type { MiddlewareHandler } from 'hono';
import { AppError } from '../../lib/errors.js';
import { verifyToken, type Role } from './service.js';

export type AuthVariables = { auth: { sub: string; role: Role } };

export const requireAuth: MiddlewareHandler<{
  Variables: AuthVariables;
}> = async (context, next) => {
  const authorization = context.req.header('Authorization');
  if (!authorization?.startsWith('Bearer '))
    throw new AppError('UNAUTHORIZED', 'Bearer token required', 401);
  context.set('auth', await verifyToken(authorization.slice(7)));
  await next();
};

export function requireRole(
  ...allowedRoles: Role[]
): MiddlewareHandler<{ Variables: AuthVariables }> {
  return async (context, next) => {
    const auth = context.get('auth');
    if (!auth)
      throw new AppError('UNAUTHORIZED', 'Authentication required', 401);
    if (!allowedRoles.includes(auth.role))
      throw new AppError('FORBIDDEN', 'Insufficient role', 403);
    await next();
  };
}
