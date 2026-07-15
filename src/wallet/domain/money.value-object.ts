import Decimal from 'decimal.js';
import { Currency } from './currency.enum';

export class MoneyError extends Error {}

export class Money {
  private static readonly SCALE = new Decimal(100);

  private constructor(
    private readonly valueInMinorUnits: number,
    public readonly currency: Currency,
  ) {
    Object.freeze(this);
  }

  static fromString(value: string, currency: Currency): Money {
    if (!/^\d+(?:\.\d{1,2})?$/.test(value)) {
      throw new MoneyError(
        'Amount must be a non-negative decimal string with at most two decimals',
      );
    }

    const decimal = new Decimal(value);
    if (!decimal.isFinite() || decimal.isNegative()) {
      throw new MoneyError('Amount must be a finite non-negative value');
    }

    const minor = decimal.mul(Money.SCALE);
    if (!minor.isInteger()) throw new MoneyError('Amount has unsupported precision');
    const minorUnits = minor.toNumber();
    if (!Number.isSafeInteger(minorUnits))
      throw new MoneyError('Amount exceeds the supported range');
    return new Money(minorUnits, currency);
  }

  static fromMinorUnits(minorUnits: number, currency: Currency): Money {
    if (!Number.isSafeInteger(minorUnits) || minorUnits < 0) {
      throw new MoneyError('Minor units must be a safe non-negative integer');
    }
    return new Money(minorUnits, currency);
  }

  get minorUnits(): number {
    return this.valueInMinorUnits;
  }

  isZero(): boolean {
    return this.valueInMinorUnits === 0;
  }

  add(other: Money): Money {
    this.assertSameCurrency(other);
    return Money.fromMinorUnits(
      this.safeResult(this.valueInMinorUnits + other.minorUnits),
      this.currency,
    );
  }

  subtract(other: Money): Money {
    this.assertSameCurrency(other);
    const result = this.valueInMinorUnits - other.minorUnits;
    if (result < 0) throw new MoneyError('Money cannot become negative');
    return Money.fromMinorUnits(result, this.currency);
  }

  convert(rate: Decimal.Value, targetCurrency: Currency): Money {
    const converted = new Decimal(this.toDecimalString())
      .mul(new Decimal(rate))
      .toDecimalPlaces(2, Decimal.ROUND_HALF_UP);
    if (!converted.isFinite() || converted.isNegative()) {
      throw new MoneyError('Conversion produced an invalid amount');
    }
    return Money.fromString(converted.toFixed(2), targetCurrency);
  }

  toDecimalString(): string {
    return new Decimal(this.valueInMinorUnits).div(Money.SCALE).toFixed(2);
  }

  private assertSameCurrency(other: Money): void {
    if (other.currency !== this.currency) throw new MoneyError('Currencies must match');
  }

  private safeResult(value: number): number {
    if (!Number.isSafeInteger(value)) throw new MoneyError('Amount exceeds the supported range');
    return value;
  }
}
