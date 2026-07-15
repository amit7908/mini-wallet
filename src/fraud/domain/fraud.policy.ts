export interface FraudEvaluation {
  fraudFlag: boolean;
  dailyTotalMinor: number;
}

export class FraudPolicy {
  static readonly DAILY_LIMIT_USD_MINOR = 1_000_000;
  static readonly LARGE_TRANSFER_USD_MINOR = 500_000;
  static readonly BURST_TRANSFER_USD_MINOR = 200_000;

  static evaluate(
    usdEquivalentMinor: number,
    dailyTotalMinor: number,
    priorLargeTransfersInWindow: number,
  ): FraudEvaluation {
    const largeTransfer = usdEquivalentMinor > FraudPolicy.LARGE_TRANSFER_USD_MINOR;
    const burst =
      usdEquivalentMinor > FraudPolicy.BURST_TRANSFER_USD_MINOR && priorLargeTransfersInWindow >= 3;
    return { fraudFlag: largeTransfer || burst, dailyTotalMinor };
  }
}
