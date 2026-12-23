import { SignJWT, jwtVerify } from 'jose';
import { config } from '../../config.js';
import { AppError } from '../../lib/errors.js';

export const roles = ['customer', 'restaurant', 'rider', 'admin'] as const;
export type Role = (typeof roles)[number];

const secret = new TextEncoder().encode(config.JWT_SECRET);

export function createToken(userId: string, role: Role): Promise<string> {
  return new SignJWT({ role })
    .setProtectedHeader({ alg: 'HS256' })
    .setSubject(userId)
    .setIssuedAt()
    .setExpirationTime('24h')
    .sign(secret);
}

export async function verifyToken(
  token: string,
): Promise<{ sub: string; role: Role }> {
  try {
    const { payload } = await jwtVerify(token, secret);
    if (
      typeof payload.sub !== 'string' ||
      !roles.includes(payload.role as Role)
    )
      throw new Error('Invalid claims');
    return { sub: payload.sub, role: payload.role as Role };
  } catch {
    throw new AppError('UNAUTHORIZED', 'Invalid or expired token', 401);
  }
}
