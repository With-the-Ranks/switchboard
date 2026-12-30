import faker from 'faker';
import { Pool } from 'pg';
import supertest from 'supertest';

import app from '../../app';
import config from '../../config';
import { crypt } from '../../lib/crypt';
import { withClient } from '../../lib/db';
import { Service } from '../../lib/types';
import { createClient, createProfile } from '../fixtures';
import { withReplicaMode } from '../helpers';

const SENT_BODY = "Hi! It's Sam 👋";

const minutesAgo = (minutes: number) =>
  new Date(Date.now() - minutes * 60 * 1000).toISOString();

// Message timestamps are stored truncated to the second
const SENT_AT = new Date(minutesAgo(10));
SENT_AT.setMilliseconds(0);

const afterSent = (ms: number) =>
  new Date(SENT_AT.getTime() + ms).toISOString();

describe('GET /messages/recently-sent', () => {
  let pool: Pool;
  let token: string;
  let profileId: string;
  let siblingProfileId: string;
  let otherClientProfileId: string;
  let messageId: string;

  const toNumber = '+12125550123';

  const check = (payload: Record<string, unknown>) =>
    supertest(app)
      .get('/messages/recently-sent')
      .set('token', token)
      .query({
        profile_id: profileId,
        to_number: toNumber,
        since: minutesAgo(15),
        ...payload,
      });

  beforeAll(async () => {
    pool = new Pool({ connectionString: config.databaseUrl });

    await withClient(pool, async (client) => {
      const makeProfile = async (id: string) => {
        const profile = await createProfile(client, {
          triggers: true,
          client: { type: 'existing', id },
          sending_account: {
            type: 'create',
            service: Service.Telnyx,
            triggers: true,
          },
          profile_service_configuration: {
            type: 'create',
            profile_service_configuration_id: faker.random.uuid(),
          },
        });
        return profile.id;
      };

      const { clientId } = await createClient(client, {});
      const { clientId: otherClientId } = await createClient(client, {});
      profileId = await makeProfile(clientId);
      siblingProfileId = await makeProfile(clientId);
      otherClientProfileId = await makeProfile(otherClientId);

      const {
        rows: [{ access_token }],
      } = await client.query<{ access_token: string }>(
        'select access_token from billing.clients where id = $1',
        [clientId]
      );
      token = crypt.encrypt(access_token);

      // Skip triggers so that no processing jobs are queued
      await withReplicaMode(client, async (replicaClient) => {
        const {
          rows: [message],
        } = await replicaClient.query<{ id: string }>(
          `
            insert into sms.outbound_messages
              (profile_id, to_number, stage, body, contact_zip_code, created_at)
            values ($1, $2, 'processing', $3, '10001', $4::timestamptz::timestamp)
            returning id
          `,
          [profileId, toNumber, SENT_BODY, SENT_AT]
        );
        messageId = message.id;
      });
    });
  });

  afterAll(() => pool.end());

  test('returns 401 without an auth token', async () => {
    const response = await supertest(app).get('/messages/recently-sent');
    expect(response.status).toBe(401);
  });

  test.each([
    ['missing to_number', { to_number: undefined }],
    ['invalid to_number', { to_number: 'abc' }],
    ['malformed profile_id', { profile_id: 'abc' }],
    ['missing since', { since: undefined }],
    ['unparseable since', { since: '5 minutes ago' }],
    ['impossible since', { since: '2026-13-45T00:00:00Z' }],
    ['since without a timezone', { since: minutesAgo(15).replace('Z', '') }],
    ['since over an hour ago', { since: minutesAgo(61) }],
    ['since in the future', { since: minutesAgo(-5) }],
  ])('returns 400 for %s', async (_name, payload) => {
    const response = await check(payload);
    expect(response.status).toBe(400);
  });

  test("returns 404 for another client's profile", async () => {
    const response = await check({ profile_id: otherClientProfileId });
    expect(response.status).toBe(404);
  });

  test.each([
    ['a message after since', {}, true],
    ['since almost an hour ago', { since: minutesAgo(59) }, true],
    [
      'since with an offset',
      { since: minutesAgo(15).replace('Z', '+00:00') },
      true,
    ],
    [
      'since in the same second as the message',
      { since: afterSent(900) },
      true,
    ],
    ['an unnormalized number', { to_number: '(212) 555-0123' }, true],
    ['a matching body', { body: SENT_BODY }, true],
    ['a different body', { body: 'Something else' }, false],
    ['an empty body', { body: '' }, false],
    ['a message just before since', { since: afterSent(1000) }, false],
    ['a different number', { to_number: '+12125550124' }, false],
  ])('handles %s', async (_name, payload, expected) => {
    const response = await check(payload);
    expect(response.status).toBe(200);
    expect(response.body).toEqual({
      recently_sent: expected,
      message_id: expected ? messageId : null,
    });
  });

  test('ignores messages from other profiles', async () => {
    const response = await check({ profile_id: siblingProfileId });
    expect(response.status).toBe(200);
    expect(response.body).toEqual({ recently_sent: false, message_id: null });
  });
});
