import 'dotenv/config';
import { z } from 'zod';

const envSchema = z.object({
  DATABASE_URL: z.string().url(),
  REDIS_URL: z.string().url(),
  REDIS_TOKEN: z.string().min(1),
  JWT_SECRET: z.string().min(1),
  ENABLE_EVAL: z.enum(['true', 'false']).transform((value) => value === 'true'),
  WEBHOOK_SECRET: z.string().min(1),
  LLM_API_KEY: z.string().optional(),
});

export const config = envSchema.parse(process.env);
export const OFFER_TTL_SECONDS = 30;
export const OFFLINE_AFTER_SECONDS = 60;
export const DISPATCH_RADIUS_KM = 5;
export const DISPATCH_CANDIDATE_LIMIT = 200;
export const DISPATCH_MAX_AGE_SECONDS = 900;
export const AVERAGE_SPEED_KMH = 20;
