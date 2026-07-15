# Mini Wallet API

An interview-focused multi-currency wallet REST API built with NestJS 11, MongoDB/Mongoose, Passport JWT, immutable money values, and atomic financial writes.

## Highlights

- USD, EUR, INR, and GBP wallets with exact integer minor-unit storage
- Registration, login, profile, deposit, withdrawal, transfer, and cursor-paginated history
- Conditional atomic debits inside MongoDB transactions
- One-hour cached exchange rates with Decimal.js conversion
- `10,000 USD` UTC daily transfer limit and non-blocking fraud flags
- Optional idempotency keys for safe financial-operation retries
- Consistent response envelopes and stable application error codes
- Swagger, Pino request-correlated logs, seed data, and Postman assets

## Requirements

- Node.js 24 LTS and npm 11+
- MongoDB Atlas free-tier cluster (transactions require a replica set; Atlas provides one by default)

## Setup

```bash
npm install
cp .env.example .env          # then set MONGODB_URI and JWT_SECRET
npm run start:dev
```

The API runs at `http://localhost:3000` and Swagger at `http://localhost:3000/api/docs`.

## Environment variables

| Variable | Purpose | Default/example |
|---|---|---|
| `NODE_ENV` | Runtime mode; seeds are blocked in production | `development` |
| `PORT` | HTTP port | `3000` |
| `MONGODB_URI` | Atlas connection string | `mongodb+srv://<user>:<pass>@<cluster>.mongodb.net/mini_wallet?retryWrites=true&w=majority` |
| `JWT_SECRET` | HS256 secret, minimum 32 random characters | required |
| `JWT_EXPIRES_IN` | Access-token lifetime | `1h` |
| `JWT_ISSUER` / `JWT_AUDIENCE` | Token validation boundaries | `mini-wallet-api` / `mini-wallet-client` |
| `EXCHANGE_RATE_URL` | USD-based rate provider | `https://open.er-api.com/v6/latest/USD` |
| `EXCHANGE_CACHE_TTL_MS` | In-memory rate TTL | `3600000` |
| `CORS_ORIGINS` | Comma-separated allowed origins | empty disables browser CORS |
| `BCRYPT_ROUNDS` | Password hashing work factor | `12` |
| `LOG_LEVEL` | Pino log level | `info` |

Joi validates configuration at startup and reports all missing or invalid values together.

## Demo data

With the Atlas cluster connected:

```bash
npm run seed
```

This command is disabled in production and resets only the two demo accounts and their related wallet/transaction data.

| User | Email | Password | Wallet |
|---|---|---|---|
| Alice | `alice@example.com` | `Password123!` | USD `10000.00` |
| Bob | `bob@example.com` | `Password123!` | INR `50000.00` |

## API

All protected endpoints use `Authorization: Bearer <accessToken>`.

| Method | Path | Description |
|---|---|---|
| GET | `/health` | Application and database health |
| POST | `/auth/register` | Register and atomically create a wallet |
| POST | `/auth/login` | Receive an HS256 access token |
| GET | `/auth/profile` | Authenticated profile |
| GET | `/wallet` | Wallet details |
| GET | `/wallet/balance` | Decimal and minor-unit balance |
| POST | `/wallet/deposit` | Simulated deposit |
| POST | `/wallet/withdraw` | Conditional atomic withdrawal |
| POST | `/wallet/transfer` | Atomic cross-currency transfer |
| GET | `/wallet/transactions` | Cursor-paginated wallet history |
| GET | `/fraud/history` | Flagged outgoing transfers |

Amounts are decimal strings, not JSON numbers:

```json
{
  "receiverWalletId": "507f1f77bcf86cd799439011",
  "amount": "250.50",
  "description": "Demo transfer"
}
```

Deposit, withdrawal, and transfer accept an optional `Idempotency-Key` header containing 1–128 safe ASCII characters. Replaying the same payload returns the original transaction; changing the payload returns `TXN_005`.

History accepts `limit` (1–100, default 20) and the opaque `cursor` returned by the preceding page.

Rate limits are 60 requests/minute globally, 5 requests/minute for login and registration, and
10 requests/minute for transfers.

## Response contract

```json
{
  "success": true,
  "message": "Transfer completed",
  "data": {}
}
```

```json
{
  "success": false,
  "errorCode": "TXN_002",
  "message": "Insufficient balance",
  "data": null
}
```

Swagger documents route-specific response examples. The stable core catalog is:

| Code | Meaning |
|---|---|
| `VALIDATION_001` | Invalid request |
| `AUTH_001` | Invalid credentials |
| `AUTH_002` | Missing, invalid, or expired token |
| `AUTH_003` | Email already registered |
| `WALLET_001` | Wallet not found |
| `WALLET_002` | Invalid amount or currency |
| `TXN_001` | Receiver wallet not found |
| `TXN_002` | Insufficient balance |
| `TXN_003` | Self-transfer rejected |
| `TXN_004` | Daily limit exceeded |
| `TXN_005` | Idempotency-key conflict |
| `TXN_006` | Concurrent wallet update |
| `CURRENCY_001` | Exchange-rate service unavailable |
| `FRAUD_001` | Fraud evaluation failed |
| `RATE_LIMIT_001` | Too many requests |
| `HEALTH_001` | Database unavailable |
| `SYSTEM_001` | Unexpected server error |

Every response includes `X-Request-ID`. A valid incoming ID is preserved; otherwise the API generates a UUID and attaches it to Pino logs.

## Financial guarantees

Transfers perform these writes inside one explicit MongoDB session:

1. Enforce fraud and the UTC daily limit.
2. Atomically debit the sender with `balanceMinor >= requestedMinor` in the update predicate.
3. Credit the receiver.
4. Insert one immutable transaction.
5. Commit everything or abort everything.

The API does not use a read-check-write balance flow and does not automatically retry write conflicts. It returns `TXN_006/409`, allowing the caller to retry with the same idempotency key.

Amounts are persisted as safe integers. Decimal.js parses input and converts exchange rates with half-up rounding; no JavaScript floating-point arithmetic is used for financial values.

## Verification

```bash
npm run build
npm run lint
npm test
npm run test:e2e
```

The focused e2e suite uses a MongoDB replica set and a deterministic exchange-rate server to verify auth, exact conversion, atomicity, concurrency, fraud, daily limits, idempotency, pagination, response envelopes, health, and request IDs.

Import `postman/Mini-Wallet-API.postman_collection.json` and `postman/Mini-Wallet-Local.postman_environment.json` for the demo workflow.
