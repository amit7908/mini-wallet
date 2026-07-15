import { CACHE_MANAGER } from '@nestjs/cache-manager';
import { HttpService } from '@nestjs/axios';
import { HttpStatus, Inject, Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Cache } from 'cache-manager';
import Decimal from 'decimal.js';
import { firstValueFrom } from 'rxjs';
import { AppException } from '../common/errors/app.exception';
import { ErrorCode } from '../common/errors/error-code.enum';
import { Currency } from '../wallet/domain/currency.enum';
import { Money } from '../wallet/domain/money.value-object';

interface ExchangeRateResponse {
  result: string;
  rates: Record<string, number>;
}

export interface ConversionResult {
  money: Money;
  rate: string;
}

export interface TransferConversionResult {
  converted: ConversionResult;
  usdEquivalent: ConversionResult;
}

@Injectable()
export class CurrencyService {
  private readonly logger = new Logger(CurrencyService.name);
  private readonly cacheKey = 'exchange-rates:USD';

  constructor(
    private readonly httpService: HttpService,
    private readonly configService: ConfigService,
    @Inject(CACHE_MANAGER) private readonly cacheManager: Cache,
  ) {}

  async convert(money: Money, targetCurrency: Currency): Promise<ConversionResult> {
    if (money.currency === targetCurrency) return { money, rate: '1' };
    const rates = await this.getRates();
    const sourceRate = this.requireRate(rates, money.currency);
    const targetRate = this.requireRate(rates, targetCurrency);
    const crossRate = targetRate.div(sourceRate);
    return { money: money.convert(crossRate, targetCurrency), rate: crossRate.toString() };
  }

  async toUsd(money: Money): Promise<ConversionResult> {
    if (money.currency === Currency.USD) return { money, rate: '1' };
    const rates = await this.getRates();
    const sourceRate = this.requireRate(rates, money.currency);
    const usdRate = new Decimal(1).div(sourceRate);
    return { money: money.convert(usdRate, Currency.USD), rate: usdRate.toString() };
  }

  async convertForTransfer(
    money: Money,
    targetCurrency: Currency,
  ): Promise<TransferConversionResult> {
    if (money.currency === Currency.USD && targetCurrency === Currency.USD) {
      const unchanged = { money, rate: '1' };
      return { converted: unchanged, usdEquivalent: unchanged };
    }

    const rates = await this.getRates();
    const sourceRate = this.requireRate(rates, money.currency);
    const targetRate = this.requireRate(rates, targetCurrency);
    const conversionRate = targetRate.div(sourceRate);
    const usdRate = new Decimal(1).div(sourceRate);
    return {
      converted: {
        money: money.convert(conversionRate, targetCurrency),
        rate: conversionRate.toString(),
      },
      usdEquivalent: {
        money: money.convert(usdRate, Currency.USD),
        rate: usdRate.toString(),
      },
    };
  }

  private async getRates(): Promise<Record<string, number>> {
    const cached = await this.cacheManager.get<Record<string, number>>(this.cacheKey);
    if (cached) return cached;

    try {
      const url = this.configService.getOrThrow<string>('EXCHANGE_RATE_URL');
      const response = await firstValueFrom(
        this.httpService.get<ExchangeRateResponse>(url, { timeout: 5_000 }),
      );
      if (response.data.result !== 'success' || !response.data.rates) {
        throw new Error('Exchange-rate provider returned an unsuccessful response');
      }
      this.requireRate(response.data.rates, Currency.USD);
      for (const currency of Object.values(Currency))
        this.requireRate(response.data.rates, currency);

      await this.cacheManager.set(
        this.cacheKey,
        response.data.rates,
        this.configService.getOrThrow<number>('EXCHANGE_CACHE_TTL_MS'),
      );
      return response.data.rates;
    } catch (error) {
      this.logger.error(
        {
          error:
            error instanceof Error
              ? { name: error.name, message: error.message }
              : { name: 'UnknownError' },
        },
        'Unable to refresh exchange rates',
      );
      throw new AppException(
        ErrorCode.EXCHANGE_RATE_UNAVAILABLE,
        'Exchange-rate service is unavailable',
        HttpStatus.SERVICE_UNAVAILABLE,
        error,
      );
    }
  }

  private requireRate(rates: Record<string, number>, currency: Currency): Decimal {
    const rate = new Decimal(String(rates[currency]));
    if (!rate.isFinite() || !rate.isPositive())
      throw new Error(`Invalid ${currency} exchange rate`);
    return rate;
  }
}
