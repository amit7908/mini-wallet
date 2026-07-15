import { Controller, Get, HttpStatus } from '@nestjs/common';
import { InjectConnection } from '@nestjs/mongoose';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { Connection, ConnectionStates } from 'mongoose';
import { ResponseMessage } from '../common/decorators/response-message.decorator';
import { ApiErrorEnvelope, ApiSuccessEnvelope } from '../common/decorators/api-envelope.decorator';
import { AppException } from '../common/errors/app.exception';
import { ErrorCode } from '../common/errors/error-code.enum';

@ApiTags('Health')
@Controller('health')
export class HealthController {
  constructor(@InjectConnection() private readonly connection: Connection) {}

  @Get()
  @ResponseMessage('OK')
  @ApiOperation({ summary: 'Check application and database health' })
  @ApiSuccessEnvelope('OK', {
    status: 'OK',
    database: 'connected',
    uptime: 123,
    timestamp: '2026-07-14T12:00:00.000Z',
  })
  @ApiErrorEnvelope(HttpStatus.SERVICE_UNAVAILABLE, {
    errorCode: ErrorCode.DATABASE_UNAVAILABLE,
    message: 'Database is unavailable',
  })
  async check() {
    try {
      if (this.connection.readyState !== ConnectionStates.connected || !this.connection.db) {
        throw new Error('MongoDB connection is not ready');
      }
      await this.connection.db.admin().ping();
    } catch (error) {
      throw new AppException(
        ErrorCode.DATABASE_UNAVAILABLE,
        'Database is unavailable',
        HttpStatus.SERVICE_UNAVAILABLE,
        error,
      );
    }
    return {
      status: 'OK',
      database: 'connected',
      uptime: Math.floor(process.uptime()),
      timestamp: new Date().toISOString(),
    };
  }
}
