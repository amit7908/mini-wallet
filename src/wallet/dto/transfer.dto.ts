import { ApiProperty } from '@nestjs/swagger';
import { IsMongoId } from 'class-validator';
import { AmountDto } from './amount.dto';

export class TransferDto extends AmountDto {
  @ApiProperty({ example: '507f1f77bcf86cd799439011' })
  @IsMongoId()
  receiverWalletId: string;
}
