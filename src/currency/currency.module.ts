import { CacheModule } from '@nestjs/cache-manager';
import { HttpModule } from '@nestjs/axios';
import { Module } from '@nestjs/common';
import { CurrencyService } from './currency.service';

@Module({
  imports: [HttpModule, CacheModule.register()],
  providers: [CurrencyService],
  exports: [CurrencyService],
})
export class CurrencyModule {}
