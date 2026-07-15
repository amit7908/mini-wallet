import { ApiResponse } from '@nestjs/swagger';
import { ErrorCode } from '../errors/error-code.enum';

interface ErrorExample {
  errorCode: ErrorCode;
  message: string;
}

export function ApiSuccessEnvelope(message: string, data: Record<string, unknown>, status = 200) {
  return ApiResponse({
    status,
    description: message,
    schema: { example: { success: true, message, data } },
  });
}

export function ApiErrorEnvelope(status: number, ...errors: ErrorExample[]) {
  return ApiResponse({
    status,
    content: {
      'application/json': {
        examples: Object.fromEntries(
          errors.map(({ errorCode, message }) => [
            errorCode,
            {
              summary: message,
              value: { success: false, errorCode, message, data: null },
            },
          ]),
        ),
      },
    },
  });
}
