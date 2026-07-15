import { AddressInfo } from 'node:net';
import { createServer, Server } from 'node:http';
import { INestApplication } from '@nestjs/common';
import { getConnectionToken } from '@nestjs/mongoose';
import { Test } from '@nestjs/testing';
import { getStorageToken } from '@nestjs/throttler';
import { MongoMemoryReplSet } from 'mongodb-memory-server';
import { Connection, Types } from 'mongoose';
import request from 'supertest';
import { configureSwagger } from '../src/config/swagger';

describe('Mini Wallet API (e2e)', () => {
  let app: INestApplication;
  let replicaSet: MongoMemoryReplSet;
  let rateServer: Server;
  let aliceToken: string;
  let bobToken: string;
  let aliceWalletId: string;
  let bobWalletId: string;
  let rateProviderFails = false;

  beforeAll(async () => {
    rateServer = createServer((_request, response) => {
      if (rateProviderFails) {
        response.writeHead(503, { 'Content-Type': 'application/json' });
        response.end(JSON.stringify({ result: 'error' }));
        return;
      }
      response.writeHead(200, { 'Content-Type': 'application/json' });
      response.end(
        JSON.stringify({
          result: 'success',
          rates: { USD: 1, EUR: 0.9, INR: 80.005, GBP: 0.8 },
        }),
      );
    });
    await new Promise<void>((resolve) => rateServer.listen(0, '127.0.0.1', resolve));
    const rateAddress = rateServer.address() as AddressInfo;

    replicaSet = await MongoMemoryReplSet.create({
      replSet: { count: 1, storageEngine: 'wiredTiger' },
    });
    Object.assign(process.env, {
      NODE_ENV: 'test',
      PORT: '3000',
      MONGODB_URI: replicaSet.getUri('wallet-e2e'),
      JWT_SECRET: 'e2e-only-jwt-secret-with-more-than-32-characters',
      JWT_EXPIRES_IN: '1h',
      JWT_ISSUER: 'mini-wallet-api',
      JWT_AUDIENCE: 'mini-wallet-client',
      EXCHANGE_RATE_URL: `http://127.0.0.1:${rateAddress.port}/latest/USD`,
      EXCHANGE_CACHE_TTL_MS: '3600000',
      CORS_ORIGINS: '',
      BCRYPT_ROUNDS: '4',
      LOG_LEVEL: 'silent',
    });

    const { AppModule } = await import('../src/app.module');
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(getStorageToken())
      .useValue({
        increment: () =>
          Promise.resolve({
            totalHits: 1,
            timeToExpire: 60,
            isBlocked: false,
            timeToBlockExpire: 0,
          }),
      })
      .compile();
    app = moduleRef.createNestApplication();
    app.useLogger(false);
    configureSwagger(app);
    await app.init();
  });

  afterAll(async () => {
    if (app) await app.close();
    if (replicaSet) await replicaSet.stop();
    if (rateServer) await new Promise<void>((resolve) => rateServer.close(() => resolve()));
  });

  it('reports health, exposes Swagger, and preserves request IDs', async () => {
    const health = await request(app.getHttpServer())
      .get('/health')
      .set('X-Request-ID', 'e2e-health-request')
      .expect(200);

    expect(health.headers['x-request-id']).toBe('e2e-health-request');
    expect(health.body).toMatchObject({
      success: true,
      message: 'OK',
      data: { status: 'OK', database: 'connected' },
    });
    expect(typeof health.body.data.uptime).toBe('number');
    expect(new Date(health.body.data.timestamp).toString()).not.toBe('Invalid Date');

    const swagger = await request(app.getHttpServer()).get('/api/docs-json').expect(200);
    expect(swagger.body.info.title).toBe('Mini Wallet API');
    expect(swagger.body.tags.map((tag: { name: string }) => tag.name)).toEqual(
      expect.arrayContaining(['Authentication', 'Wallet', 'Fraud', 'Health']),
    );
    const transferDocs = swagger.body.paths['/wallet/transfer'].post.responses;
    expect(
      transferDocs['201'].content['application/json'].schema.example.data.transaction.type,
    ).toBe('transfer');
    expect(transferDocs['401']).toBeDefined();
    expect(transferDocs['404'].content['application/json'].examples.TXN_001).toBeDefined();
    expect(transferDocs['503'].content['application/json'].examples.CURRENCY_001).toBeDefined();
    expect(
      swagger.body.paths['/auth/login'].post.responses['401'].content['application/json'].examples
        .AUTH_001,
    ).toBeDefined();
    expect(
      swagger.body.paths['/auth/register'].post.responses['409'].content['application/json']
        .examples.AUTH_003,
    ).toBeDefined();
  });

  it('registers users atomically, prevents duplicate email, and authenticates JWTs', async () => {
    const alice = await register('Alice', 'alice.e2e@example.com', 'USD');
    const bob = await register('Bob', 'bob.e2e@example.com', 'INR');
    aliceWalletId = alice.body.data.wallet.id;
    bobWalletId = bob.body.data.wallet.id;

    expect(alice.headers['x-request-id']).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/,
    );
    expect(alice.body.data.wallet).toMatchObject({
      balance: '0.00',
      minorUnits: 0,
      currency: 'USD',
    });
    await request(app.getHttpServer())
      .post('/auth/register')
      .send({
        name: 'Duplicate Alice',
        email: 'alice.e2e@example.com',
        password: 'Password123!',
        defaultCurrency: 'USD',
      })
      .expect(409)
      .expect(({ body }) => expect(body.errorCode).toBe('AUTH_003'));

    aliceToken = await login('alice.e2e@example.com');
    bobToken = await login('bob.e2e@example.com');
    const profile = await request(app.getHttpServer())
      .get('/auth/profile')
      .set('Authorization', `Bearer ${aliceToken}`)
      .expect(200);
    expect(profile.body.data).toMatchObject({ name: 'Alice', email: 'alice.e2e@example.com' });
    expect(profile.body.data).not.toHaveProperty('passwordHash');

    await request(app.getHttpServer()).get('/wallet').expect(401);

    const parts = aliceToken.split('.');
    parts[2] = `${parts[2][0] === 'a' ? 'b' : 'a'}${parts[2].slice(1)}`;
    await request(app.getHttpServer())
      .get('/auth/profile')
      .set('Authorization', `Bearer ${parts.join('.')}`)
      .expect(401)
      .expect(({ body }) => expect(body.errorCode).toBe('AUTH_002'));
  });

  it('uses exact money values and makes idempotent deposits and withdrawals', async () => {
    for (const [amount, errorCode] of [
      [1, 'VALIDATION_001'],
      ['1.001', 'VALIDATION_001'],
      ['0', 'WALLET_002'],
      ['90071992547409.92', 'WALLET_002'],
    ] as const) {
      await request(app.getHttpServer())
        .post('/wallet/deposit')
        .set('Authorization', `Bearer ${aliceToken}`)
        .send({ amount })
        .expect(400)
        .expect(({ body }) => expect(body.errorCode).toBe(errorCode));
    }

    const deposit = await request(app.getHttpServer())
      .post('/wallet/deposit')
      .set('Authorization', `Bearer ${aliceToken}`)
      .set('Idempotency-Key', 'e2e-deposit-001')
      .send({ amount: '15000.00', description: 'Fund concurrency tests' })
      .expect(201);
    expect(deposit.body.data.walletBalance).toEqual({
      balance: '15000.00',
      currency: 'USD',
      minorUnits: 1_500_000,
    });

    const replay = await request(app.getHttpServer())
      .post('/wallet/deposit')
      .set('Authorization', `Bearer ${aliceToken}`)
      .set('Idempotency-Key', 'e2e-deposit-001')
      .send({ amount: '15000.00', description: 'Fund concurrency tests' })
      .expect(201);
    expect(replay.body.data.transaction.id).toBe(deposit.body.data.transaction.id);
    expect(replay.body.data.walletBalance.minorUnits).toBe(1_500_000);

    await request(app.getHttpServer())
      .post('/wallet/withdraw')
      .set('Authorization', `Bearer ${aliceToken}`)
      .send({ amount: '20000.00' })
      .expect(422)
      .expect(({ body }) => expect(body.errorCode).toBe('TXN_002'));

    await request(app.getHttpServer())
      .post('/wallet/deposit')
      .set('Authorization', `Bearer ${aliceToken}`)
      .set('Idempotency-Key', 'e2e-deposit-001')
      .send({ amount: '1.00', description: 'Changed request' })
      .expect(409)
      .expect(({ body }) => expect(body.errorCode).toBe('TXN_005'));

    const withdrawal = await request(app.getHttpServer())
      .post('/wallet/withdraw')
      .set('Authorization', `Bearer ${aliceToken}`)
      .send({ amount: '500.00' })
      .expect(201);
    expect(withdrawal.body.data.walletBalance.balance).toBe('14500.00');
  });

  it('rejects a credit that would exceed the safe-integer balance range', async () => {
    await register('Max Balance', 'max-balance.e2e@example.com', 'USD');
    const token = await login('max-balance.e2e@example.com');

    await request(app.getHttpServer())
      .post('/wallet/deposit')
      .set('Authorization', `Bearer ${token}`)
      .send({ amount: '90071992547409.91' })
      .expect(201);

    await request(app.getHttpServer())
      .post('/wallet/deposit')
      .set('Authorization', `Bearer ${token}`)
      .send({ amount: '0.01' })
      .expect(400)
      .expect(({ body }) => expect(body.errorCode).toBe('WALLET_002'));

    const balance = await request(app.getHttpServer())
      .get('/wallet/balance')
      .set('Authorization', `Bearer ${token}`)
      .expect(200);
    expect(balance.body.data.minorUnits).toBe(Number.MAX_SAFE_INTEGER);
  });

  it('rejects invalid, self, and exchange-failed transfers without changing balances', async () => {
    await request(app.getHttpServer())
      .post('/wallet/transfer')
      .set('Authorization', `Bearer ${aliceToken}`)
      .send({ receiverWalletId: new Types.ObjectId().toString(), amount: '10.00' })
      .expect(404)
      .expect(({ body }) => expect(body.errorCode).toBe('TXN_001'));

    await request(app.getHttpServer())
      .post('/wallet/transfer')
      .set('Authorization', `Bearer ${aliceToken}`)
      .send({ receiverWalletId: aliceWalletId, amount: '10.00' })
      .expect(400)
      .expect(({ body }) => expect(body.errorCode).toBe('TXN_003'));

    rateProviderFails = true;
    await request(app.getHttpServer())
      .post('/wallet/transfer')
      .set('Authorization', `Bearer ${aliceToken}`)
      .send({ receiverWalletId: bobWalletId, amount: '10.00' })
      .expect(503)
      .expect(({ body }) => expect(body.errorCode).toBe('CURRENCY_001'));
    rateProviderFails = false;

    const [aliceBalance, bobBalance] = await Promise.all([
      request(app.getHttpServer())
        .get('/wallet/balance')
        .set('Authorization', `Bearer ${aliceToken}`)
        .expect(200),
      request(app.getHttpServer())
        .get('/wallet/balance')
        .set('Authorization', `Bearer ${bobToken}`)
        .expect(200),
    ]);
    expect(aliceBalance.body.data.minorUnits).toBe(1_450_000);
    expect(bobBalance.body.data.minorUnits).toBe(0);
  });

  it('transfers atomically, rounds half-up, and does not expose receiver balance', async () => {
    const transfer = await request(app.getHttpServer())
      .post('/wallet/transfer')
      .set('Authorization', `Bearer ${aliceToken}`)
      .set('Idempotency-Key', 'e2e-transfer-001')
      .send({ receiverWalletId: bobWalletId, amount: '1.00', description: 'USD to INR' })
      .expect(201);

    expect(transfer.body.data.senderBalance).toEqual({
      balance: '14499.00',
      currency: 'USD',
      minorUnits: 1_449_900,
    });
    expect(transfer.body.data.receiverCredited).toEqual({
      amount: '80.01',
      currency: 'INR',
      minorUnits: 8_001,
    });
    expect(transfer.body.data).not.toHaveProperty('receiverBalance');
    expect(transfer.body.data.transaction.senderWalletId).toBe(aliceWalletId);

    const bobBalance = await request(app.getHttpServer())
      .get('/wallet/balance')
      .set('Authorization', `Bearer ${bobToken}`)
      .expect(200);
    expect(bobBalance.body.data).toEqual({
      balance: '80.01',
      currency: 'INR',
      minorUnits: 8_001,
    });

    const replay = await request(app.getHttpServer())
      .post('/wallet/transfer')
      .set('Authorization', `Bearer ${aliceToken}`)
      .set('Idempotency-Key', 'e2e-transfer-001')
      .send({ receiverWalletId: bobWalletId, amount: '1.00', description: 'USD to INR' })
      .expect(201);
    expect(replay.body.data.transaction.id).toBe(transfer.body.data.transaction.id);

    await request(app.getHttpServer())
      .post('/wallet/transfer')
      .set('Authorization', `Bearer ${bobToken}`)
      .send({ receiverWalletId: aliceWalletId, amount: '0.01' })
      .expect(400)
      .expect(({ body }) => expect(body.errorCode).toBe('WALLET_002'));

    await request(app.getHttpServer())
      .post('/wallet/transfer')
      .set('Authorization', `Bearer ${bobToken}`)
      .send({ receiverWalletId: aliceWalletId, amount: '100.00' })
      .expect(422)
      .expect(({ body }) => expect(body.errorCode).toBe('TXN_002'));

    const balanceAfterRejectedTransfer = await request(app.getHttpServer())
      .get('/wallet/balance')
      .set('Authorization', `Bearer ${bobToken}`)
      .expect(200);
    expect(balanceAfterRejectedTransfer.body.data.minorUnits).toBe(8_001);
  });

  it('flags large transfers, rejects the daily-limit breach, and paginates histories', async () => {
    const flagged = await request(app.getHttpServer())
      .post('/wallet/transfer')
      .set('Authorization', `Bearer ${aliceToken}`)
      .send({ receiverWalletId: bobWalletId, amount: '5100.00' })
      .expect(201);
    expect(flagged.body.data.transaction.fraudFlag).toBe(true);

    await request(app.getHttpServer())
      .post('/wallet/transfer')
      .set('Authorization', `Bearer ${aliceToken}`)
      .send({ receiverWalletId: bobWalletId, amount: '5000.00' })
      .expect(422)
      .expect(({ body }) => expect(body.errorCode).toBe('TXN_004'));

    const balance = await request(app.getHttpServer())
      .get('/wallet/balance')
      .set('Authorization', `Bearer ${aliceToken}`)
      .expect(200);
    expect(balance.body.data.balance).toBe('9399.00');

    const fraudHistory = await request(app.getHttpServer())
      .get('/fraud/history?limit=20')
      .set('Authorization', `Bearer ${aliceToken}`)
      .expect(200);
    expect(fraudHistory.body.data.items).toHaveLength(1);
    expect(fraudHistory.body.data.items[0].fraudFlag).toBe(true);

    const firstPage = await request(app.getHttpServer())
      .get('/wallet/transactions?limit=1')
      .set('Authorization', `Bearer ${aliceToken}`)
      .expect(200);
    expect(firstPage.body.data.items).toHaveLength(1);
    expect(firstPage.body.data.hasMore).toBe(true);
    expect(typeof firstPage.body.data.nextCursor).toBe('string');

    const secondPage = await request(app.getHttpServer())
      .get(
        `/wallet/transactions?limit=1&cursor=${encodeURIComponent(firstPage.body.data.nextCursor)}`,
      )
      .set('Authorization', `Bearer ${aliceToken}`)
      .expect(200);
    expect(secondPage.body.data.items[0].id).not.toBe(firstPage.body.data.items[0].id);
  });

  it('prevents concurrent transfers from overdrawing a wallet', async () => {
    const charlie = await register('Charlie', 'charlie.e2e@example.com', 'USD');
    const charlieToken = await login('charlie.e2e@example.com');
    expect(charlie.body.data.wallet.currency).toBe('USD');

    await request(app.getHttpServer())
      .post('/wallet/deposit')
      .set('Authorization', `Bearer ${charlieToken}`)
      .send({ amount: '100.00' })
      .expect(201);

    const makeTransfer = (key: string) =>
      request(app.getHttpServer())
        .post('/wallet/transfer')
        .set('Authorization', `Bearer ${charlieToken}`)
        .set('Idempotency-Key', key)
        .send({ receiverWalletId: bobWalletId, amount: '80.00' });

    const results = await Promise.all([
      makeTransfer('charlie-concurrent-1'),
      makeTransfer('charlie-concurrent-2'),
    ]);
    const statuses = results.map((result) => result.status);
    expect(statuses.filter((status) => status === 201)).toHaveLength(1);
    expect(statuses.some((status) => status === 409 || status === 422)).toBe(true);

    const balance = await request(app.getHttpServer())
      .get('/wallet/balance')
      .set('Authorization', `Bearer ${charlieToken}`)
      .expect(200);
    expect(balance.body.data).toEqual({ balance: '20.00', currency: 'USD', minorUnits: 2_000 });
  });

  it('flags the fourth high-value transfer in a ten-minute burst', async () => {
    await register('Dave', 'dave.e2e@example.com', 'USD');
    const daveToken = await login('dave.e2e@example.com');
    await request(app.getHttpServer())
      .post('/wallet/deposit')
      .set('Authorization', `Bearer ${daveToken}`)
      .send({ amount: '9000.00' })
      .expect(201);

    const transfers = [];
    for (let index = 0; index < 4; index += 1) {
      transfers.push(
        await request(app.getHttpServer())
          .post('/wallet/transfer')
          .set('Authorization', `Bearer ${daveToken}`)
          .set('Idempotency-Key', `dave-burst-${index}`)
          .send({ receiverWalletId: bobWalletId, amount: '2001.00' })
          .expect(201),
      );
    }
    expect(
      transfers.slice(0, 3).every(({ body }) => body.data.transaction.fraudFlag === false),
    ).toBe(true);
    expect(transfers[3].body.data.transaction.fraudFlag).toBe(true);
  });

  it('returns the health error envelope when MongoDB is unavailable', async () => {
    const connection = app.get<Connection>(getConnectionToken());
    await connection.close();

    await request(app.getHttpServer())
      .get('/health')
      .expect(503)
      .expect(({ body }) =>
        expect(body).toMatchObject({
          success: false,
          errorCode: 'HEALTH_001',
          data: null,
        }),
      );
  });

  async function register(name: string, email: string, defaultCurrency: string) {
    return request(app.getHttpServer())
      .post('/auth/register')
      .send({ name, email, password: 'Password123!', defaultCurrency })
      .expect(201);
  }

  async function login(email: string): Promise<string> {
    const response = await request(app.getHttpServer())
      .post('/auth/login')
      .send({ email, password: 'Password123!' })
      .expect(200);
    return response.body.data.accessToken as string;
  }
});
