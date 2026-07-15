import { createHash } from 'node:crypto';
import { HttpStatus, Injectable, Logger } from '@nestjs/common';
import { InjectConnection, InjectModel } from '@nestjs/mongoose';
import { ClientSession, Connection, Model, Types } from 'mongoose';
import { AppException } from '../common/errors/app.exception';
import { ErrorCode } from '../common/errors/error-code.enum';
import { CurrencyService } from '../currency/currency.service';
import { FraudService } from '../fraud/fraud.service';
import { PaginationDto } from '../transaction/dto/pagination.dto';
import {
  Transaction,
  TransactionDocument,
  TransactionStatus,
  TransactionType,
} from '../transaction/transaction.schema';
import { TransactionService } from '../transaction/transaction.service';
import { Currency } from './domain/currency.enum';
import { Money, MoneyError } from './domain/money.value-object';
import { DepositDto } from './dto/deposit.dto';
import { TransferDto } from './dto/transfer.dto';
import { WithdrawDto } from './dto/withdraw.dto';
import { Wallet, WalletDocument } from './wallet.schema';

@Injectable()
export class WalletService {
  private readonly logger = new Logger(WalletService.name);

  constructor(
    @InjectModel(Wallet.name) private readonly walletModel: Model<Wallet>,
    @InjectModel(Transaction.name) private readonly transactionModel: Model<Transaction>,
    @InjectConnection() private readonly connection: Connection,
    private readonly currencyService: CurrencyService,
    private readonly fraudService: FraudService,
    private readonly transactionService: TransactionService,
  ) {}

  async findForUser(userId: string): Promise<WalletDocument> {
    const wallet = await this.walletModel.findOne({ userId: this.objectId(userId) }).exec();
    if (!wallet) {
      throw new AppException(ErrorCode.WALLET_NOT_FOUND, 'Wallet not found', HttpStatus.NOT_FOUND);
    }
    return wallet;
  }

  async getWallet(userId: string) {
    return this.serializeWallet(await this.findForUser(userId));
  }

  async getBalance(userId: string) {
    const wallet = await this.findForUser(userId);
    return this.serializeBalance(wallet.balanceMinor, wallet.currency);
  }

  async deposit(userId: string, dto: DepositDto, rawKey?: string) {
    const wallet = await this.findForUser(userId);
    const amount = this.positiveMoney(dto.amount, wallet.currency);
    const key = this.idempotencyKey(rawKey);
    const requestHash = this.requestHash({
      amount: amount.toDecimalString(),
      description: dto.description ?? null,
    });
    const existing = await this.existingTransaction(
      userId,
      TransactionType.CREDIT,
      key,
      requestHash,
    );
    if (existing) return this.movementResponse(existing);

    const session = await this.connection.startSession();
    try {
      session.startTransaction();
      const updated = await this.walletModel.findOneAndUpdate(
        {
          _id: wallet._id,
          balanceMinor: { $lte: Number.MAX_SAFE_INTEGER - amount.minorUnits },
        },
        { $inc: { balanceMinor: amount.minorUnits, __v: 1 } },
        { returnDocument: 'after', runValidators: true, session },
      );
      if (!updated) {
        throw new AppException(
          ErrorCode.INVALID_MONEY,
          'Resulting balance exceeds the supported range',
          HttpStatus.BAD_REQUEST,
        );
      }
      const transaction = await this.createTransaction(
        {
          initiatedByUserId: this.objectId(userId),
          walletId: wallet._id,
          type: TransactionType.CREDIT,
          amountMinor: amount.minorUnits,
          originalAmountMinor: amount.minorUnits,
          originalCurrency: wallet.currency,
          convertedAmountMinor: amount.minorUnits,
          convertedCurrency: wallet.currency,
          exchangeRate: '1',
          balanceAfterMinor: updated.balanceMinor,
          status: TransactionStatus.COMPLETED,
          fraudFlag: false,
          description: dto.description,
          idempotencyKey: key,
          requestHash: key ? requestHash : undefined,
        },
        session,
      );
      const response = this.movementResponse(transaction);
      await session.commitTransaction();
      this.logger.log(
        { userId, walletId: wallet.id, transactionId: transaction.id },
        'Deposit completed',
      );
      return response;
    } catch (error) {
      return this.handleOperationError(
        error,
        session,
        userId,
        TransactionType.CREDIT,
        key,
        requestHash,
      );
    } finally {
      await session.endSession();
    }
  }

  async withdraw(userId: string, dto: WithdrawDto, rawKey?: string) {
    const wallet = await this.findForUser(userId);
    const amount = this.positiveMoney(dto.amount, wallet.currency);
    const key = this.idempotencyKey(rawKey);
    const requestHash = this.requestHash({
      amount: amount.toDecimalString(),
      description: dto.description ?? null,
    });
    const existing = await this.existingTransaction(
      userId,
      TransactionType.DEBIT,
      key,
      requestHash,
    );
    if (existing) return this.movementResponse(existing);

    const session = await this.connection.startSession();
    try {
      session.startTransaction();
      const updated = await this.walletModel.findOneAndUpdate(
        { _id: wallet._id, balanceMinor: { $gte: amount.minorUnits } },
        { $inc: { balanceMinor: -amount.minorUnits, __v: 1 } },
        { returnDocument: 'after', runValidators: true, session },
      );
      if (!updated) {
        throw new AppException(
          ErrorCode.INSUFFICIENT_BALANCE,
          'Insufficient balance',
          HttpStatus.UNPROCESSABLE_ENTITY,
        );
      }
      const transaction = await this.createTransaction(
        {
          initiatedByUserId: this.objectId(userId),
          walletId: wallet._id,
          type: TransactionType.DEBIT,
          amountMinor: amount.minorUnits,
          originalAmountMinor: amount.minorUnits,
          originalCurrency: wallet.currency,
          convertedAmountMinor: amount.minorUnits,
          convertedCurrency: wallet.currency,
          exchangeRate: '1',
          balanceAfterMinor: updated.balanceMinor,
          status: TransactionStatus.COMPLETED,
          fraudFlag: false,
          description: dto.description,
          idempotencyKey: key,
          requestHash: key ? requestHash : undefined,
        },
        session,
      );
      const response = this.movementResponse(transaction);
      await session.commitTransaction();
      this.logger.log(
        { userId, walletId: wallet.id, transactionId: transaction.id },
        'Withdrawal completed',
      );
      return response;
    } catch (error) {
      return this.handleOperationError(
        error,
        session,
        userId,
        TransactionType.DEBIT,
        key,
        requestHash,
      );
    } finally {
      await session.endSession();
    }
  }

  async transfer(userId: string, dto: TransferDto, rawKey?: string) {
    const sender = await this.findForUser(userId);
    const receiver = await this.walletModel.findById(dto.receiverWalletId).exec();
    if (!receiver) {
      throw new AppException(
        ErrorCode.RECEIVER_NOT_FOUND,
        'Receiver wallet not found',
        HttpStatus.NOT_FOUND,
      );
    }
    if (sender.id === receiver.id) {
      throw new AppException(
        ErrorCode.SELF_TRANSFER,
        'Cannot transfer to the same wallet',
        HttpStatus.BAD_REQUEST,
      );
    }

    const amount = this.positiveMoney(dto.amount, sender.currency);
    const key = this.idempotencyKey(rawKey);
    const requestHash = this.requestHash({
      amount: amount.toDecimalString(),
      receiverWalletId: receiver.id,
      description: dto.description ?? null,
    });
    const existing = await this.existingTransaction(
      userId,
      TransactionType.TRANSFER,
      key,
      requestHash,
    );
    if (existing) return this.transferResponse(existing);

    const { converted, usdEquivalent } = await this.currencyService.convertForTransfer(
      amount,
      receiver.currency,
    );
    if (converted.money.isZero() || usdEquivalent.money.isZero()) {
      throw new AppException(
        ErrorCode.INVALID_MONEY,
        'Amount is too small after currency conversion',
        HttpStatus.BAD_REQUEST,
      );
    }

    const session = await this.connection.startSession();
    try {
      session.startTransaction();
      const fraud = await this.fraudService.evaluateTransfer(
        sender._id,
        usdEquivalent.money.minorUnits,
        session,
      );
      const debitedSender = await this.walletModel.findOneAndUpdate(
        { _id: sender._id, balanceMinor: { $gte: amount.minorUnits } },
        { $inc: { balanceMinor: -amount.minorUnits, __v: 1 } },
        { returnDocument: 'after', runValidators: true, session },
      );
      if (!debitedSender) {
        throw new AppException(
          ErrorCode.INSUFFICIENT_BALANCE,
          'Insufficient balance',
          HttpStatus.UNPROCESSABLE_ENTITY,
        );
      }
      const creditedReceiver = await this.walletModel.findOneAndUpdate(
        {
          _id: receiver._id,
          balanceMinor: { $lte: Number.MAX_SAFE_INTEGER - converted.money.minorUnits },
        },
        { $inc: { balanceMinor: converted.money.minorUnits, __v: 1 } },
        { returnDocument: 'after', runValidators: true, session },
      );
      if (!creditedReceiver) {
        throw new AppException(
          ErrorCode.INVALID_MONEY,
          'Receiver balance exceeds the supported range',
          HttpStatus.BAD_REQUEST,
        );
      }
      const transaction = await this.createTransaction(
        {
          initiatedByUserId: this.objectId(userId),
          senderWalletId: sender._id,
          receiverWalletId: receiver._id,
          type: TransactionType.TRANSFER,
          amountMinor: amount.minorUnits,
          originalAmountMinor: amount.minorUnits,
          originalCurrency: sender.currency,
          convertedAmountMinor: converted.money.minorUnits,
          convertedCurrency: receiver.currency,
          exchangeRate: converted.rate,
          usdEquivalentMinor: usdEquivalent.money.minorUnits,
          balanceAfterMinor: debitedSender.balanceMinor,
          status: TransactionStatus.COMPLETED,
          fraudFlag: fraud.fraudFlag,
          description: dto.description,
          idempotencyKey: key,
          requestHash: key ? requestHash : undefined,
        },
        session,
      );
      const response = this.transferResponse(transaction);
      await session.commitTransaction();
      this.logger.log(
        {
          userId,
          senderWalletId: sender.id,
          receiverWalletId: receiver.id,
          transactionId: transaction.id,
          fraudFlag: fraud.fraudFlag,
        },
        fraud.fraudFlag ? 'Transfer completed and fraud-flagged' : 'Transfer completed',
      );
      return response;
    } catch (error) {
      return this.handleOperationError(
        error,
        session,
        userId,
        TransactionType.TRANSFER,
        key,
        requestHash,
      );
    } finally {
      await session.endSession();
    }
  }

  async history(userId: string, pagination: PaginationDto) {
    const wallet = await this.findForUser(userId);
    return this.transactionService.walletHistory(wallet._id, pagination);
  }

  private positiveMoney(value: string, currency: Currency): Money {
    try {
      const money = Money.fromString(value, currency);
      if (money.isZero()) throw new MoneyError('Amount must be greater than zero');
      return money;
    } catch (error) {
      throw new AppException(
        ErrorCode.INVALID_MONEY,
        error instanceof Error ? error.message : 'Invalid amount',
        HttpStatus.BAD_REQUEST,
      );
    }
  }

  private async createTransaction(
    input: Omit<Transaction, 'createdAt' | 'updatedAt'>,
    session: ClientSession,
  ): Promise<TransactionDocument> {
    const transaction = new this.transactionModel(input);
    return transaction.save({ session });
  }

  private async existingTransaction(
    userId: string,
    type: TransactionType,
    key: string | undefined,
    requestHash: string,
  ): Promise<TransactionDocument | null> {
    if (!key) return null;
    const existing = await this.transactionModel
      .findOne({ initiatedByUserId: this.objectId(userId), type, idempotencyKey: key })
      .exec();
    if (existing && existing.requestHash !== requestHash) {
      throw new AppException(
        ErrorCode.IDEMPOTENCY_CONFLICT,
        'Idempotency key was already used with a different request',
        HttpStatus.CONFLICT,
      );
    }
    return existing;
  }

  private async handleOperationError(
    error: unknown,
    session: ClientSession,
    userId: string,
    type: TransactionType,
    key: string | undefined,
    requestHash: string,
  ): Promise<never> {
    await this.abortTransaction(session);
    const concurrencyConflict = this.isConcurrencyConflict(error);
    if (key && (this.isDuplicateKey(error) || concurrencyConflict)) {
      const existing = await this.existingTransaction(userId, type, key, requestHash);
      if (existing) {
        return (
          type === TransactionType.TRANSFER
            ? this.transferResponse(existing)
            : this.movementResponse(existing)
        ) as never;
      }
    }
    if (error instanceof AppException) throw error;
    if (concurrencyConflict) {
      throw new AppException(
        ErrorCode.CONCURRENT_UPDATE,
        'Concurrent wallet update; retry the request',
        HttpStatus.CONFLICT,
        error,
      );
    }
    throw error;
  }

  private movementResponse(transaction: TransactionDocument) {
    return {
      transaction: this.transactionService.serialize(transaction),
      walletBalance: this.serializeBalance(
        transaction.balanceAfterMinor,
        transaction.originalCurrency,
      ),
    };
  }

  private transferResponse(transaction: TransactionDocument) {
    return {
      transaction: this.transactionService.serialize(transaction),
      senderBalance: this.serializeBalance(
        transaction.balanceAfterMinor,
        transaction.originalCurrency,
      ),
      receiverCredited: {
        amount: Money.fromMinorUnits(
          transaction.convertedAmountMinor,
          transaction.convertedCurrency,
        ).toDecimalString(),
        currency: transaction.convertedCurrency,
        minorUnits: transaction.convertedAmountMinor,
      },
    };
  }

  private serializeWallet(wallet: WalletDocument) {
    return {
      id: wallet.id,
      userId: wallet.userId.toString(),
      ...this.serializeBalance(wallet.balanceMinor, wallet.currency),
      createdAt: wallet.createdAt,
      updatedAt: wallet.updatedAt,
    };
  }

  private serializeBalance(minorUnits: number, currency: Currency) {
    return {
      balance: Money.fromMinorUnits(minorUnits, currency).toDecimalString(),
      currency,
      minorUnits,
    };
  }

  private idempotencyKey(rawKey?: string): string | undefined {
    if (rawKey === undefined) return undefined;
    const key = rawKey.trim();
    if (!/^[A-Za-z0-9._:-]{1,128}$/.test(key)) {
      throw new AppException(
        ErrorCode.VALIDATION,
        'Idempotency-Key must contain 1-128 letters, numbers, dots, underscores, colons, or hyphens',
        HttpStatus.BAD_REQUEST,
      );
    }
    return key;
  }

  private requestHash(value: Record<string, unknown>): string {
    return createHash('sha256').update(JSON.stringify(value)).digest('hex');
  }

  private objectId(id: string): Types.ObjectId {
    if (!Types.ObjectId.isValid(id)) {
      throw new AppException(ErrorCode.VALIDATION, 'Invalid identifier', HttpStatus.BAD_REQUEST);
    }
    return new Types.ObjectId(id);
  }

  private isDuplicateKey(error: unknown): error is { code: number } {
    return typeof error === 'object' && error !== null && 'code' in error && error.code === 11000;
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

  private async abortTransaction(session: ClientSession): Promise<void> {
    if (!session.inTransaction()) return;
    try {
      await session.abortTransaction();
    } catch (abortError) {
      this.logger.warn({ abortError }, 'Transaction was already aborted by MongoDB');
    }
  }
}
