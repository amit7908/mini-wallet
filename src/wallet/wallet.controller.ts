import { Body, Controller, Get, Headers, HttpStatus, Post, Query, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiHeader, ApiOperation, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import { ApiErrorEnvelope, ApiSuccessEnvelope } from '../common/decorators/api-envelope.decorator';
import { ResponseMessage } from '../common/decorators/response-message.decorator';
import { ErrorCode } from '../common/errors/error-code.enum';
import { AuthenticatedUser } from '../common/interfaces/authenticated-user.interface';
import { PaginationDto } from '../transaction/dto/pagination.dto';
import { DepositDto } from './dto/deposit.dto';
import { TransferDto } from './dto/transfer.dto';
import { WithdrawDto } from './dto/withdraw.dto';
import { WalletService } from './wallet.service';

const TRANSACTION_EXAMPLE = {
  id: '507f1f77bcf86cd799439013',
  senderWalletId: '507f191e810c19729de860ea',
  receiverWalletId: '507f191e810c19729de860eb',
  type: 'transfer',
  amount: '100.00',
  originalAmount: '100.00',
  originalCurrency: 'USD',
  convertedAmount: '8000.00',
  convertedCurrency: 'INR',
  exchangeRate: '80',
  usdEquivalent: '100.00',
  status: 'completed',
  fraudFlag: false,
  createdAt: '2026-07-14T12:00:00.000Z',
};

const MOVEMENT_TRANSACTION_EXAMPLE = {
  id: '507f1f77bcf86cd799439013',
  walletId: '507f191e810c19729de860ea',
  type: 'credit',
  amount: '100.00',
  originalAmount: '100.00',
  originalCurrency: 'USD',
  convertedAmount: '100.00',
  convertedCurrency: 'USD',
  exchangeRate: '1',
  status: 'completed',
  fraudFlag: false,
  createdAt: '2026-07-14T12:00:00.000Z',
};

const BALANCE_EXAMPLE = { balance: '100.25', currency: 'USD', minorUnits: 10025 };

@ApiTags('Wallet')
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
@Controller('wallet')
export class WalletController {
  constructor(private readonly walletService: WalletService) {}

  @Get()
  @ResponseMessage('Wallet retrieved')
  @ApiOperation({ summary: 'Get the authenticated wallet' })
  @ApiSuccessEnvelope('Wallet retrieved', {
    id: '507f191e810c19729de860ea',
    userId: '507f1f77bcf86cd799439011',
    ...BALANCE_EXAMPLE,
  })
  @ApiErrorEnvelope(404, { errorCode: ErrorCode.WALLET_NOT_FOUND, message: 'Wallet not found' })
  wallet(@CurrentUser() user: AuthenticatedUser) {
    return this.walletService.getWallet(user.userId);
  }

  @Get('balance')
  @ResponseMessage('Wallet balance retrieved')
  @ApiOperation({ summary: 'Get the authenticated wallet balance' })
  @ApiSuccessEnvelope('Wallet balance retrieved', BALANCE_EXAMPLE)
  @ApiErrorEnvelope(404, { errorCode: ErrorCode.WALLET_NOT_FOUND, message: 'Wallet not found' })
  balance(@CurrentUser() user: AuthenticatedUser) {
    return this.walletService.getBalance(user.userId);
  }

  @Post('deposit')
  @ApiHeader({
    name: 'Idempotency-Key',
    required: false,
    description: '1-128 safe ASCII characters; reuse only with an identical payload',
    example: 'wallet-operation-20260714-001',
  })
  @ResponseMessage('Deposit completed')
  @ApiOperation({ summary: 'Deposit simulated funds' })
  @ApiSuccessEnvelope(
    'Deposit completed',
    { transaction: MOVEMENT_TRANSACTION_EXAMPLE, walletBalance: BALANCE_EXAMPLE },
    HttpStatus.CREATED,
  )
  @ApiErrorEnvelope(400, {
    errorCode: ErrorCode.INVALID_MONEY,
    message: 'Invalid amount or currency',
  })
  @ApiErrorEnvelope(404, { errorCode: ErrorCode.WALLET_NOT_FOUND, message: 'Wallet not found' })
  @ApiErrorEnvelope(
    409,
    {
      errorCode: ErrorCode.IDEMPOTENCY_CONFLICT,
      message: 'Idempotency key conflicts with the original request',
    },
    {
      errorCode: ErrorCode.CONCURRENT_UPDATE,
      message: 'Concurrent wallet update; retry the request',
    },
  )
  deposit(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: DepositDto,
    @Headers('idempotency-key') idempotencyKey?: string,
  ) {
    return this.walletService.deposit(user.userId, dto, idempotencyKey);
  }

  @Post('withdraw')
  @ApiHeader({
    name: 'Idempotency-Key',
    required: false,
    description: '1-128 safe ASCII characters; reuse only with an identical payload',
    example: 'wallet-operation-20260714-002',
  })
  @ResponseMessage('Withdrawal completed')
  @ApiOperation({ summary: 'Withdraw simulated funds' })
  @ApiSuccessEnvelope(
    'Withdrawal completed',
    {
      transaction: { ...MOVEMENT_TRANSACTION_EXAMPLE, type: 'debit' },
      walletBalance: BALANCE_EXAMPLE,
    },
    HttpStatus.CREATED,
  )
  @ApiErrorEnvelope(400, {
    errorCode: ErrorCode.INVALID_MONEY,
    message: 'Invalid amount or currency',
  })
  @ApiErrorEnvelope(404, { errorCode: ErrorCode.WALLET_NOT_FOUND, message: 'Wallet not found' })
  @ApiErrorEnvelope(
    409,
    {
      errorCode: ErrorCode.IDEMPOTENCY_CONFLICT,
      message: 'Idempotency key conflicts with the original request',
    },
    {
      errorCode: ErrorCode.CONCURRENT_UPDATE,
      message: 'Concurrent wallet update; retry the request',
    },
  )
  @ApiErrorEnvelope(422, {
    errorCode: ErrorCode.INSUFFICIENT_BALANCE,
    message: 'Insufficient balance',
  })
  withdraw(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: WithdrawDto,
    @Headers('idempotency-key') idempotencyKey?: string,
  ) {
    return this.walletService.withdraw(user.userId, dto, idempotencyKey);
  }

  @Post('transfer')
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @ApiHeader({
    name: 'Idempotency-Key',
    required: false,
    description: '1-128 safe ASCII characters; reuse only with an identical payload',
    example: 'wallet-operation-20260714-003',
  })
  @ResponseMessage('Transfer completed')
  @ApiOperation({ summary: 'Transfer funds to another wallet' })
  @ApiSuccessEnvelope(
    'Transfer completed',
    {
      transaction: TRANSACTION_EXAMPLE,
      senderBalance: { balance: '750.00', currency: 'USD', minorUnits: 75000 },
      receiverCredited: { amount: '8000.00', currency: 'INR', minorUnits: 800000 },
    },
    HttpStatus.CREATED,
  )
  @ApiErrorEnvelope(
    400,
    { errorCode: ErrorCode.INVALID_MONEY, message: 'Invalid amount or currency' },
    { errorCode: ErrorCode.SELF_TRANSFER, message: 'Cannot transfer to the same wallet' },
  )
  @ApiErrorEnvelope(
    404,
    { errorCode: ErrorCode.WALLET_NOT_FOUND, message: 'Wallet not found' },
    { errorCode: ErrorCode.RECEIVER_NOT_FOUND, message: 'Receiver wallet not found' },
  )
  @ApiErrorEnvelope(
    409,
    {
      errorCode: ErrorCode.IDEMPOTENCY_CONFLICT,
      message: 'Idempotency key conflicts with the original request',
    },
    {
      errorCode: ErrorCode.CONCURRENT_UPDATE,
      message: 'Concurrent wallet update; retry the request',
    },
  )
  @ApiErrorEnvelope(
    422,
    { errorCode: ErrorCode.INSUFFICIENT_BALANCE, message: 'Insufficient balance' },
    { errorCode: ErrorCode.DAILY_LIMIT_EXCEEDED, message: 'Daily transfer limit exceeded' },
  )
  @ApiErrorEnvelope(503, {
    errorCode: ErrorCode.EXCHANGE_RATE_UNAVAILABLE,
    message: 'Exchange-rate service is unavailable',
  })
  @ApiErrorEnvelope(
    500,
    { errorCode: ErrorCode.FRAUD_EVALUATION_FAILED, message: 'Unable to evaluate fraud rules' },
    { errorCode: ErrorCode.SYSTEM_ERROR, message: 'An unexpected error occurred' },
  )
  transfer(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: TransferDto,
    @Headers('idempotency-key') idempotencyKey?: string,
  ) {
    return this.walletService.transfer(user.userId, dto, idempotencyKey);
  }

  @Get('transactions')
  @ResponseMessage('Transaction history retrieved')
  @ApiOperation({ summary: 'List wallet transactions with cursor pagination' })
  @ApiSuccessEnvelope('Transaction history retrieved', {
    items: [TRANSACTION_EXAMPLE],
    nextCursor: 'eyJjcmVhdGVkQXQiOiIyMDI2LTA3LTE0VDEyOjAwOjAwLjAwMFoiLCJpZCI6Ii4uLiJ9',
    hasMore: true,
  })
  @ApiErrorEnvelope(400, { errorCode: ErrorCode.VALIDATION, message: 'Invalid pagination cursor' })
  @ApiErrorEnvelope(404, { errorCode: ErrorCode.WALLET_NOT_FOUND, message: 'Wallet not found' })
  transactions(@CurrentUser() user: AuthenticatedUser, @Query() pagination: PaginationDto) {
    return this.walletService.history(user.userId, pagination);
  }
}
