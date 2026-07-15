import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument, Types } from 'mongoose';
import { Currency } from '../wallet/domain/currency.enum';

export enum TransactionType {
  CREDIT = 'credit',
  DEBIT = 'debit',
  TRANSFER = 'transfer',
}

export enum TransactionStatus {
  COMPLETED = 'completed',
}

export type TransactionDocument = HydratedDocument<Transaction>;

@Schema({ timestamps: true })
export class Transaction {
  @Prop({ required: true, type: Types.ObjectId, ref: 'User' })
  initiatedByUserId: Types.ObjectId;

  @Prop({ type: Types.ObjectId, ref: 'Wallet' })
  walletId?: Types.ObjectId;

  @Prop({ type: Types.ObjectId, ref: 'Wallet' })
  senderWalletId?: Types.ObjectId;

  @Prop({ type: Types.ObjectId, ref: 'Wallet' })
  receiverWalletId?: Types.ObjectId;

  @Prop({ required: true, enum: TransactionType })
  type: TransactionType;

  @Prop({ required: true, min: 1 })
  amountMinor: number;

  @Prop({ required: true, min: 1 })
  originalAmountMinor: number;

  @Prop({ required: true, enum: Currency })
  originalCurrency: Currency;

  @Prop({ required: true, min: 1 })
  convertedAmountMinor: number;

  @Prop({ required: true, enum: Currency })
  convertedCurrency: Currency;

  @Prop({ required: true })
  exchangeRate: string;

  @Prop({ min: 0 })
  usdEquivalentMinor?: number;

  @Prop({ required: true, min: 0 })
  balanceAfterMinor: number;

  @Prop({ required: true, enum: TransactionStatus, default: TransactionStatus.COMPLETED })
  status: TransactionStatus;

  @Prop({ required: true, default: false })
  fraudFlag: boolean;

  @Prop({ trim: true, maxlength: 255 })
  description?: string;

  @Prop({ trim: true, maxlength: 128 })
  idempotencyKey?: string;

  @Prop()
  requestHash?: string;

  createdAt: Date;
  updatedAt: Date;
}

export const TransactionSchema = SchemaFactory.createForClass(Transaction);
TransactionSchema.index({ walletId: 1, createdAt: -1, _id: -1 });
TransactionSchema.index({ senderWalletId: 1, type: 1, createdAt: -1, _id: -1 });
TransactionSchema.index({ receiverWalletId: 1, createdAt: -1, _id: -1 });
TransactionSchema.index({ senderWalletId: 1, fraudFlag: 1, createdAt: -1, _id: -1 });
TransactionSchema.index(
  { initiatedByUserId: 1, type: 1, idempotencyKey: 1 },
  {
    unique: true,
    partialFilterExpression: { idempotencyKey: { $type: 'string' } },
  },
);
