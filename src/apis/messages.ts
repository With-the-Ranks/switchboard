import express from 'express';
import { DatabaseError } from 'pg';
import { z } from 'zod';

import { pgPool } from '../db';
import { auth, ClientAuthenticatedRequest } from '../lib/auth';
import { PostgresErrorCodes } from '../lib/postgres-errors';
import { normalize } from '../lib/utils';
import { errToObj, logger } from '../logger';

const app = express();

// tslint:disable-next-line: variable-name
const RecentlySentSchema = z.object({
  profile_id: z.string().uuid(),
  to_number: z.string(),
  interval: z.string().min(1),
  body: z.string().optional(),
});

// The lookup scans every message created within the interval using the created_at index,
// so longer intervals would need an index on to_number
const MAX_INTERVAL = '1 hour';

const INVALID_INTERVAL_CODES: string[] = [
  PostgresErrorCodes.InvalidDatetimeFormat,
  PostgresErrorCodes.DatetimeFieldOverflow,
  PostgresErrorCodes.IntervalFieldOverflow,
];

/**
 * Check whether a message was recently requested to a number from a profile.
 *
 * This reads sms.outbound_messages rather than the routing or telco tables so that
 * messages still waiting to be processed by the worker are included.
 *
 * This is a POST so that message bodies are kept out of URLs, which are logged.
 */
app.post('/recently-sent', auth.client, async (req, res) => {
  const { client: clientId } = req as ClientAuthenticatedRequest;
  const parsed = RecentlySentSchema.safeParse(req.body);

  if (!parsed.success) {
    return res.status(400).json({
      error:
        'profile_id (uuid), to_number and interval are required; body is an optional string',
    });
  }

  const { profile_id, to_number, interval, body } = parsed.data;

  const toNumber = normalize(to_number);
  if (toNumber === 'invalid') {
    return res
      .status(400)
      .json({ error: `Invalid phone number: ${to_number}` });
  }

  try {
    const {
      rows: [profile],
    } = await pgPool.query<{ is_allowed_interval: boolean }>(
      `
        select
          $3::interval > interval '0'
            and $3::interval <= $4::interval as is_allowed_interval
        from sms.profiles
        where id = $1 and client_id = $2
      `,
      [profile_id, clientId, interval, MAX_INTERVAL]
    );

    if (!profile) {
      return res.status(404).json({ error: 'Profile not found' });
    }

    if (!profile.is_allowed_interval) {
      return res.status(400).json({
        error: `interval must be positive and at most ${MAX_INTERVAL}`,
      });
    }

    const {
      rows: [{ recently_sent }],
    } = await pgPool.query<{ recently_sent: boolean }>(
      `
        select exists (
          select 1
          from sms.outbound_messages
          where to_number = $1
            and profile_id = $2
            and created_at >= (now() - $3::interval)::timestamp
            and ($4::text is null or body = $4)
        ) as recently_sent
      `,
      [toNumber, profile_id, interval, body ?? null]
    );

    return res.json({ recently_sent });
  } catch (err) {
    const { code } = err as DatabaseError;
    if (code !== undefined && INVALID_INTERVAL_CODES.includes(code)) {
      return res.status(400).json({ error: `Invalid interval: ${interval}` });
    }

    logger.error('error in recently-sent: ', errToObj(err));
    return res.status(500).json({ error: 'Internal server error' });
  }
});

export default app;
