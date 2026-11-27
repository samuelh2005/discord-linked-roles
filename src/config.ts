import { z } from 'zod';

const schema = z.object({
  PORT: z.coerce.number().default(3000),
  BASE_URL: z.string().url().transform((v) => v.replace(/\/$/, '')),
  COOKIE_SECRET: z.string().min(32),
  TOKEN_ENC_KEY: z.string(),
  INTERNAL_API_TOKEN: z.string().min(16),
  DATABASE_PATH: z.string().default('data.db'),
  RESYNC_INTERVAL_MIN: z.coerce.number().default(15),

  DISCORD_APP_ID: z.string(),
  DISCORD_BOT_TOKEN: z.string(),
  PLATFORM_NAME: z.string().default('My Service'),

  LOGTO_ENDPOINT: z.string().url().transform((v) => v.replace(/\/$/, '')),
  LOGTO_APP_ID: z.string(),
  LOGTO_APP_SECRET: z.string(),
  LOGTO_M2M_ID: z.string(),
  LOGTO_M2M_SECRET: z.string(),
  LOGTO_MGMT_RESOURCE: z.string(),
  LOGTO_DISCORD_TARGET: z.string(),
  LOGTO_DIRECT_SIGN_IN: z.string().optional(),

  ROLE_MEMBER: z.string().default('Member'),
  ROLE_STAFF: z.string().default('Staff'),
});

export const config = schema.parse(process.env);
