import Joi from 'joi';
import ms, { type StringValue } from 'ms';

function validateDuration(value: string, helpers: Joi.CustomHelpers): string | Joi.ErrorReport {
  if (!/^\d+(?:\.\d+)?(?:ms|s|m|h|d|w|y)$/i.test(value)) {
    return helpers.error('duration.positive');
  }
  const duration = ms(value as StringValue);
  return typeof duration === 'number' && Number.isFinite(duration) && duration >= 1_000
    ? value
    : helpers.error('duration.positive');
}

function validateOrigins(value: string, helpers: Joi.CustomHelpers): string | Joi.ErrorReport {
  if (value === '') return value;

  for (const candidate of value.split(',').map((origin) => origin.trim())) {
    try {
      const origin = new URL(candidate);
      const hasOriginOnly =
        origin.pathname === '/' &&
        origin.search === '' &&
        origin.hash === '' &&
        origin.username === '' &&
        origin.password === '' &&
        candidate === origin.origin;
      if (!['http:', 'https:'].includes(origin.protocol) || !hasOriginOnly || candidate === '*') {
        return helpers.error('origins.invalid');
      }
    } catch {
      return helpers.error('origins.invalid');
    }
  }
  return value;
}

export const envValidationSchema = Joi.object({
  NODE_ENV: Joi.string().valid('development', 'test', 'production').default('development'),
  PORT: Joi.number().port().default(3000),
  MONGODB_URI: Joi.string()
    .uri({ scheme: ['mongodb', 'mongodb+srv'] })
    .required(),
  JWT_SECRET: Joi.string().min(32).required(),
  JWT_EXPIRES_IN: Joi.string()
    .custom(validateDuration, 'positive duration validation')
    .messages({
      'duration.positive': '{{#label}} must include a unit and be at least 1s, such as 1h',
    })
    .default('1h'),
  JWT_ISSUER: Joi.string().default('mini-wallet-api'),
  JWT_AUDIENCE: Joi.string().default('mini-wallet-client'),
  EXCHANGE_RATE_URL: Joi.string().uri().default('https://open.er-api.com/v6/latest/USD'),
  EXCHANGE_CACHE_TTL_MS: Joi.number().integer().positive().default(3_600_000),
  CORS_ORIGINS: Joi.string()
    .allow('')
    .custom(validateOrigins, 'HTTP origin-list validation')
    .messages({
      'origins.invalid': '{{#label}} must contain only comma-separated HTTP(S) origins',
    })
    .default(''),
  BCRYPT_ROUNDS: Joi.number().integer().min(4).max(15).default(12),
  LOG_LEVEL: Joi.string()
    .valid('fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent')
    .default('info'),
});
