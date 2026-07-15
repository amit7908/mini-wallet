import { ArgumentsHost, Catch, ExceptionFilter, HttpException, Logger } from '@nestjs/common';
import { Request, Response } from 'express';
import { AppException } from './app.exception';
import { ErrorCode } from './error-code.enum';

type HttpErrorResponse = { message?: string | string[] };

@Catch()
export class GlobalExceptionFilter implements ExceptionFilter {
  private readonly logger = new Logger(GlobalExceptionFilter.name);

  catch(exception: unknown, host: ArgumentsHost): void {
    const context = host.switchToHttp();
    const request = context.getRequest<Request & { id?: string }>();
    const response = context.getResponse<Response>();

    const normalized = this.normalize(exception);
    if (normalized.status >= 500) {
      const error =
        exception instanceof Error
          ? { name: exception.name, message: exception.message, stack: exception.stack }
          : { name: 'UnknownError' };
      this.logger.error(
        {
          errorCode: normalized.errorCode,
          method: request.method,
          path: request.originalUrl,
          requestId: request.id,
          error,
        },
        normalized.message,
      );
    }

    response.status(normalized.status).json({
      success: false,
      errorCode: normalized.errorCode,
      message: normalized.message,
      data: null,
    });
  }

  private normalize(exception: unknown): {
    status: number;
    errorCode: ErrorCode;
    message: string;
  } {
    if (exception instanceof AppException) {
      return {
        status: exception.getStatus(),
        errorCode: exception.errorCode,
        message: exception.message,
      };
    }

    if (exception instanceof HttpException) {
      const status = exception.getStatus();
      const payload = exception.getResponse();
      const response =
        typeof payload === 'string' ? { message: payload } : (payload as HttpErrorResponse);
      const rawMessage = response.message ?? exception.message;
      const message = Array.isArray(rawMessage) ? rawMessage.join('; ') : rawMessage;

      switch (status) {
        case 400:
        case 422:
          return { status, errorCode: ErrorCode.VALIDATION, message };
        case 401:
          return { status, errorCode: ErrorCode.INVALID_TOKEN, message: 'Authentication required' };
        case 403:
          return { status, errorCode: ErrorCode.FORBIDDEN, message: 'Access denied' };
        case 404:
          return { status, errorCode: ErrorCode.RESOURCE_NOT_FOUND, message };
        case 409:
          return { status, errorCode: ErrorCode.RESOURCE_CONFLICT, message };
        case 429:
          return { status, errorCode: ErrorCode.RATE_LIMIT_EXCEEDED, message: 'Too many requests' };
        default:
          return {
            status,
            errorCode: status >= 500 ? ErrorCode.SYSTEM_ERROR : ErrorCode.VALIDATION,
            message: status >= 500 ? 'An unexpected error occurred' : message,
          };
      }
    }

    return {
      status: 500,
      errorCode: ErrorCode.SYSTEM_ERROR,
      message: 'An unexpected error occurred',
    };
  }
}
