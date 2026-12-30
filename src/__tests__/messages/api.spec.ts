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

describe('POST /messages/recently-sent', () => {
  let pool: Pool;
  let token: string;
  let profileId: string;
  let siblingProfileId: string;
  let otherClientProfileId: string;

  // Sent 10 minutes ago
  const toNumber = '+12125550123';

  const check = (payload: Record<string, unknown>) =>
    supertest(app)
      .post('/messages/recently-sent')
      .set('token', token)
      .send({
        profile_id: profileId,
        to_number: toNumber,
        interval: '15 minutes',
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
      await withReplicaMode(client, (replicaClient) =>
        replicaClient.query(
          `
            insert into sms.outbound_messages
              (profile_id, to_number, stage, body, contact_zip_code, created_at)
            select id, $2, 'processing', $3, '10001', now() - interval '10 minutes'
            from unnest($1::uuid[]) as id
          `,
          [[profileId, otherClientProfileId], toNumber, SENT_BODY]
        )
      );
    });
  });

  afterAll(() => pool.end());

  test('returns 401 without an auth token', async () => {
    const response = await supertest(app).post('/messages/recently-sent');
    expect(response.status).toBe(401);
  });

  test.each([
    ['missing to_number', { to_number: undefined }],
    ['invalid to_number', { to_number: 'abc' }],
    ['malformed profile_id', { profile_id: 'abc' }],
    ['missing interval', { interval: undefined }],
    ['unparseable interval', { interval: 'a while' }],
    ['overflowing interval', { interval: '99999999999 years' }],
    ['interval over the maximum', { interval: '61 minutes' }],
    ['negative interval', { interval: '-5 minutes' }],
  ])('returns 400 for %s', async (_name, payload) => {
    const response = await check(payload);
    expect(response.status).toBe(400);
  });

  test("returns 404 for another client's profile", async () => {
    const response = await check({ profile_id: otherClientProfileId });
    expect(response.status).toBe(404);
  });

  test.each([
    ['a message within the interval', {}, true],
    ['the maximum interval', { interval: '1 hour' }, true],
    ['an unnormalized number', { to_number: '(212) 555-0123' }, true],
    ['a matching body', { body: SENT_BODY }, true],
    ['a different body', { body: 'Something else' }, false],
    ['an empty body', { body: '' }, false],
    ['a message older than the interval', { interval: '5 mins' }, false],
    ['a different number', { to_number: '+12125550124' }, false],
  ])('handles %s', async (_name, payload, expected) => {
    const response = await check(payload);
    expect(response.status).toBe(200);
    expect(response.body).toEqual({ recently_sent: expected });
  });

  test('ignores messages from other profiles', async () => {
    const response = await check({ profile_id: siblingProfileId });
    expect(response.status).toBe(200);
    expect(response.body).toEqual({ recently_sent: false });
  });
});
