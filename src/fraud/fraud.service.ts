import { HttpStatus, Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { ClientSession, Model, Types } from 'mongoose';
import { AppException } from '../common/errors/app.exception';
import { ErrorCode } from '../common/errors/error-code.enum';
import { PaginationDto } from '../transaction/dto/pagination.dto';
import { Transaction, TransactionStatus, TransactionType } from '../transaction/transaction.schema';
import { TransactionService } from '../transaction/transaction.service';
import { FraudPolicy } from './domain/fraud.policy';

@Injectable()
export class FraudService {
  constructor(
    @InjectModel(Transaction.name) private readonly transactionModel: Model<Transaction>,
    private readonly transactionService: TransactionService,
  ) {}

  async evaluateTransfer(
    senderWalletId: Types.ObjectId,
    usdEquivalentMinor: number,
    session: ClientSession,
  ) {
    try {
      const now = new Date();
      const startOfDay = new Date(
        Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()),
      );
      const tenMinutesAgo = new Date(now.getTime() - 10 * 60 * 1_000);

      // A MongoDB client session may only execute one operation at a time.
      const dailyResult = await this.transactionModel
        .aggregate<{ total: number }>([
          {
            $match: {
              senderWalletId,
              type: TransactionType.TRANSFER,
              status: TransactionStatus.COMPLETED,
              createdAt: { $gte: startOfDay },
            },
          },
          { $group: { _id: null, total: { $sum: '$usdEquivalentMinor' } } },
        ])
        .session(session);
      const priorLargeTransfers = await this.transactionModel
        .countDocuments({
          senderWalletId,
          type: TransactionType.TRANSFER,
          status: TransactionStatus.COMPLETED,
          usdEquivalentMinor: { $gt: FraudPolicy.BURST_TRANSFER_USD_MINOR },
          createdAt: { $gte: tenMinutesAgo },
        })
        .session(session);

      const dailyTotalMinor = dailyResult[0]?.total ?? 0;
      if (dailyTotalMinor + usdEquivalentMinor > FraudPolicy.DAILY_LIMIT_USD_MINOR) {
        throw new AppException(
          ErrorCode.DAILY_LIMIT_EXCEEDED,
          'Daily transfer limit exceeded',
          HttpStatus.UNPROCESSABLE_ENTITY,
        );
      }
      return FraudPolicy.evaluate(usdEquivalentMinor, dailyTotalMinor, priorLargeTransfers);
    } catch (error) {
      if (error instanceof AppException) throw error;
      if (this.isConcurrencyConflict(error)) throw error;
      throw new AppException(
        ErrorCode.FRAUD_EVALUATION_FAILED,
        'Unable to evaluate fraud rules',
        HttpStatus.INTERNAL_SERVER_ERROR,
        error,
      );
    }
  }

  history(walletId: Types.ObjectId, pagination: PaginationDto) {
    return this.transactionService.fraudHistory(walletId, pagination);
  }

  private isConcurrencyConflict(error: unknown): boolean {
    if (typeof error !== 'object' || error === null) return false;
    const candidate = error as { code?: number; hasErrorLabel?: (label: string) => boolean };
    return (
      candidate.code === 112 ||
      candidate.code === 251 ||
      candidate.hasErrorLabel?.('TransientTransactionError') === true
    );
  }
}
