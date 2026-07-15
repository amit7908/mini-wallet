import { Body, Controller, Get, HttpCode, HttpStatus, Post, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import { ApiErrorEnvelope, ApiSuccessEnvelope } from '../common/decorators/api-envelope.decorator';
import { ResponseMessage } from '../common/decorators/response-message.decorator';
import { ErrorCode } from '../common/errors/error-code.enum';
import { AuthenticatedUser } from '../common/interfaces/authenticated-user.interface';
import { AuthService } from './auth.service';
import { LoginDto } from './dto/login.dto';
import { RegisterDto } from './dto/register.dto';
import { JwtAuthGuard } from './jwt-auth.guard';

@ApiTags('Authentication')
@ApiErrorEnvelope(429, {
  errorCode: ErrorCode.RATE_LIMIT_EXCEEDED,
  message: 'Too many requests',
})
@ApiErrorEnvelope(500, {
  errorCode: ErrorCode.SYSTEM_ERROR,
  message: 'An unexpected error occurred',
})
@Controller('auth')
export class AuthController {
  constructor(private readonly authService: AuthService) {}

  @Post('register')
  @Throttle({ default: { limit: 5, ttl: 60_000 } })
  @ResponseMessage('Registration successful')
  @ApiOperation({ summary: 'Register a user and create their wallet' })
  @ApiSuccessEnvelope(
    'Registration successful',
    {
      user: {
        id: '507f1f77bcf86cd799439011',
        name: 'Alice',
        email: 'alice@example.com',
        defaultCurrency: 'USD',
      },
      wallet: {
        id: '507f191e810c19729de860ea',
        userId: '507f1f77bcf86cd799439011',
        balance: '0.00',
        minorUnits: 0,
        currency: 'USD',
      },
    },
    HttpStatus.CREATED,
  )
  @ApiErrorEnvelope(400, { errorCode: ErrorCode.VALIDATION, message: 'Invalid request' })
  @ApiErrorEnvelope(409, {
    errorCode: ErrorCode.EMAIL_EXISTS,
    message: 'Email is already registered',
  })
  register(@Body() dto: RegisterDto) {
    return this.authService.register(dto);
  }

  @Post('login')
  @HttpCode(HttpStatus.OK)
  @Throttle({ default: { limit: 5, ttl: 60_000 } })
  @ResponseMessage('Login successful')
  @ApiOperation({ summary: 'Authenticate and receive a JWT access token' })
  @ApiSuccessEnvelope('Login successful', {
    accessToken: '<jwt>',
    tokenType: 'Bearer',
    expiresIn: '1h',
  })
  @ApiErrorEnvelope(400, { errorCode: ErrorCode.VALIDATION, message: 'Invalid request' })
  @ApiErrorEnvelope(401, {
    errorCode: ErrorCode.INVALID_CREDENTIALS,
    message: 'Invalid email or password',
  })
  login(@Body() dto: LoginDto) {
    return this.authService.login(dto);
  }

  @Get('profile')
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth()
  @ResponseMessage('Profile retrieved')
  @ApiOperation({ summary: 'Get the authenticated user profile' })
  @ApiSuccessEnvelope('Profile retrieved', {
    id: '507f1f77bcf86cd799439011',
    name: 'Alice',
    email: 'alice@example.com',
    defaultCurrency: 'USD',
  })
  @ApiErrorEnvelope(401, {
    errorCode: ErrorCode.INVALID_TOKEN,
    message: 'Authentication required',
  })
  profile(@CurrentUser() user: AuthenticatedUser) {
    return this.authService.profile(user.userId);
  }
}
