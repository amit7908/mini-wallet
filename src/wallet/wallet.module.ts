import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { AuthModule } from '../auth/auth.module';
import { CurrencyModule } from '../currency/currency.module';
import { FraudModule } from '../fraud/fraud.module';
import { TransactionModule } from '../transaction/transaction.module';
import { WalletController } from './wallet.controller';
import { Wallet, WalletSchema } from './wallet.schema';
import { WalletService } from './wallet.service';

@Module({
  imports: [
    AuthModule,
    CurrencyModule,
    FraudModule,
    TransactionModule,
    MongooseModule.forFeature([{ name: Wallet.name, schema: WalletSchema }]),
  ],
  controllers: [WalletController],
  providers: [WalletService],
  exports: [WalletService, MongooseModule],
})
export class WalletModule {}
