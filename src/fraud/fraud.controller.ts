import { Controller, Get, HttpStatus, Query, UseGuards } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { Model, Types } from 'mongoose';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import { ApiErrorEnvelope, ApiSuccessEnvelope } from '../common/decorators/api-envelope.decorator';
import { ResponseMessage } from '../common/decorators/response-message.decorator';
import { AppException } from '../common/errors/app.exception';
import { ErrorCode } from '../common/errors/error-code.enum';
import { AuthenticatedUser } from '../common/interfaces/authenticated-user.interface';
import { PaginationDto } from '../transaction/dto/pagination.dto';
import { Wallet } from '../wallet/wallet.schema';
import { FraudService } from './fraud.service';

@ApiTags('Fraud')
@ApiBearerAuth()
@ApiErrorEnvelope(401, {
  errorCode: ErrorCode.INVALID_TOKEN,
  message: 'Authentication required',
})
@ApiErrorEnvelope(429, {
  errorCode: ErrorCode.RATE_LIMIT_EXCEEDED,
  message: 'Too many requests',
})
@ApiErrorEnvelope(500, {
  errorCode: ErrorCode.SYSTEM_ERROR,
  message: 'An unexpected error occurred',
})
@UseGuards(JwtAuthGuard)
@Controller('fraud')
export class FraudController {
  constructor(
    private readonly fraudService: FraudService,
    @InjectModel(Wallet.name) private readonly walletModel: Model<Wallet>,
  ) {}

  @Get('history')
  @ResponseMessage('Fraud history retrieved')
  @ApiOperation({ summary: 'List the authenticated wallet fraud-flagged transfers' })
  @ApiSuccessEnvelope('Fraud history retrieved', {
    items: [
      {
        id: '507f1f77bcf86cd799439013',
        type: 'transfer',
        originalAmount: '5100.00',
        originalCurrency: 'USD',
        fraudFlag: true,
        createdAt: '2026-07-14T12:00:00.000Z',
      },
    ],
    nextCursor: null,
    hasMore: false,
  })
  @ApiErrorEnvelope(400, { errorCode: ErrorCode.VALIDATION, message: 'Invalid pagination cursor' })
  @ApiErrorEnvelope(404, { errorCode: ErrorCode.WALLET_NOT_FOUND, message: 'Wallet not found' })
  async history(@CurrentUser() user: AuthenticatedUser, @Query() pagination: PaginationDto) {
    const wallet = await this.walletModel
      .findOne({ userId: new Types.ObjectId(user.userId) })
      .exec();
    if (!wallet) {
      throw new AppException(ErrorCode.WALLET_NOT_FOUND, 'Wallet not found', HttpStatus.NOT_FOUND);
    }
    return this.fraudService.history(wallet._id, pagination);
  }
}
