import { HttpStatus, Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, QueryFilter, Types } from 'mongoose';
import { AppException } from '../common/errors/app.exception';
import { ErrorCode } from '../common/errors/error-code.enum';
import { Currency } from '../wallet/domain/currency.enum';
import { Money } from '../wallet/domain/money.value-object';
import { PaginationDto } from './dto/pagination.dto';
import { Transaction, TransactionDocument } from './transaction.schema';

interface CursorPayload {
  createdAt: string;
  id: string;
}

@Injectable()
export class TransactionService {
  constructor(
    @InjectModel(Transaction.name) private readonly transactionModel: Model<Transaction>,
  ) {}

  async walletHistory(walletId: Types.ObjectId, pagination: PaginationDto) {
    return this.paginate(
      {
        $or: [{ walletId }, { senderWalletId: walletId }, { receiverWalletId: walletId }],
      },
      pagination,
    );
  }

  async fraudHistory(walletId: Types.ObjectId, pagination: PaginationDto) {
    return this.paginate({ senderWalletId: walletId, fraudFlag: true }, pagination);
  }

  serialize(transaction: TransactionDocument) {
    return {
      id: transaction.id,
      walletId: transaction.walletId?.toString(),
      senderWalletId: transaction.senderWalletId?.toString(),
      receiverWalletId: transaction.receiverWalletId?.toString(),
      type: transaction.type,
      amount: Money.fromMinorUnits(
        transaction.amountMinor,
        transaction.originalCurrency,
      ).toDecimalString(),
      originalAmount: Money.fromMinorUnits(
        transaction.originalAmountMinor,
        transaction.originalCurrency,
      ).toDecimalString(),
      originalCurrency: transaction.originalCurrency,
      convertedAmount: Money.fromMinorUnits(
        transaction.convertedAmountMinor,
        transaction.convertedCurrency,
      ).toDecimalString(),
      convertedCurrency: transaction.convertedCurrency,
      exchangeRate: transaction.exchangeRate,
      usdEquivalent:
        transaction.usdEquivalentMinor === undefined
          ? undefined
          : Money.fromMinorUnits(transaction.usdEquivalentMinor, Currency.USD).toDecimalString(),
      status: transaction.status,
      fraudFlag: transaction.fraudFlag,
      description: transaction.description,
      createdAt: transaction.createdAt,
    };
  }

  private async paginate(filter: QueryFilter<Transaction>, pagination: PaginationDto) {
    const cursorFilter = pagination.cursor ? this.cursorFilter(pagination.cursor) : undefined;
    const finalFilter: QueryFilter<Transaction> = cursorFilter
      ? { $and: [filter, cursorFilter] }
      : filter;
    const documents = await this.transactionModel
      .find(finalFilter)
      .sort({ createdAt: -1, _id: -1 })
      .limit(pagination.limit + 1)
      .exec();

    const hasMore = documents.length > pagination.limit;
    const page = hasMore ? documents.slice(0, pagination.limit) : documents;
    const last = page.at(-1);
    return {
      items: page.map((transaction) => this.serialize(transaction)),
      nextCursor: hasMore && last ? this.encodeCursor(last) : null,
      hasMore,
    };
  }

  private cursorFilter(cursor: string): QueryFilter<Transaction> {
    try {
      const payload = JSON.parse(
        Buffer.from(cursor, 'base64url').toString('utf8'),
      ) as CursorPayload;
      const createdAt = new Date(payload.createdAt);
      if (Number.isNaN(createdAt.getTime()) || !Types.ObjectId.isValid(payload.id))
        throw new Error();
      const id = new Types.ObjectId(payload.id);
      return {
        $or: [{ createdAt: { $lt: createdAt } }, { createdAt, _id: { $lt: id } }],
      };
    } catch {
      throw new AppException(
        ErrorCode.VALIDATION,
        'Invalid pagination cursor',
        HttpStatus.BAD_REQUEST,
      );
    }
  }

  private encodeCursor(transaction: TransactionDocument): string {
    return Buffer.from(
      JSON.stringify({ createdAt: transaction.createdAt.toISOString(), id: transaction.id }),
    ).toString('base64url');
  }
}
