import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument, Types } from 'mongoose';
import { Currency } from './domain/currency.enum';

export type WalletDocument = HydratedDocument<Wallet>;

@Schema({ timestamps: true, optimisticConcurrency: true })
export class Wallet {
  @Prop({ required: true, type: Types.ObjectId, ref: 'User' })
  userId: Types.ObjectId;

  @Prop({
    required: true,
    min: 0,
    max: Number.MAX_SAFE_INTEGER,
    default: 0,
    validate: {
      validator: Number.isSafeInteger,
      message: 'balanceMinor must be a safe integer',
    },
  })
  balanceMinor: number;

  @Prop({ required: true, enum: Currency })
  currency: Currency;

  createdAt: Date;
  updatedAt: Date;
}

export const WalletSchema = SchemaFactory.createForClass(Wallet);
WalletSchema.index({ userId: 1 }, { unique: true });
