import express from 'express';
import { z } from 'zod';

import { pgPool } from '../db';
import { auth, ClientAuthenticatedRequest } from '../lib/auth';
import { normalize } from '../lib/utils';
import { errToObj, logger } from '../logger';

const app = express();

// The lookup scans every message created after `since` using the created_at index, so
// looking further back would need an index on to_number
const MAX_LOOKBACK_MS = 60 * 60 * 1000;

// tslint:disable-next-line: variable-name
const RecentlySentSchema = z.object({
  profile_id: z.string().uuid(),
  to_number: z.string(),
  since: z
    .string()
    .datetime({ offset: true })
    // This also runs when the format check fails, so it must handle any string
    .refine((since) => {
      const lookback = Date.now() - Date.parse(since);
      return lookback >= 0 && lookback <= MAX_LOOKBACK_MS;
    }),
  body: z.string().optional(),
});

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
        'profile_id (uuid), to_number and since (ISO 8601 timestamp with timezone, within the past hour) are required; body is an optional string',
    });
  }

  const { profile_id, to_number, since, body } = parsed.data;

  const toNumber = normalize(to_number);
  if (toNumber === 'invalid') {
    return res
      .status(400)
      .json({ error: `Invalid phone number: ${to_number}` });
  }

  try {
    const {
      rows: [profile],
    } = await pgPool.query<{ id: string }>(
      'select id from sms.profiles where id = $1 and client_id = $2',
      [profile_id, clientId]
    );

    if (!profile) {
      return res.status(404).json({ error: 'Profile not found' });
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
            -- created_at is truncated to the second
            and created_at >= date_trunc('second', $3::timestamptz)::timestamp
            and ($4::text is null or body = $4)
        ) as recently_sent
      `,
      [toNumber, profile_id, since, body ?? null]
    );

    return res.json({ recently_sent });
  } catch (err) {
    logger.error('error in recently-sent: ', errToObj(err));
    return res.status(500).json({ error: 'Internal server error' });
  }
});

export default app;
