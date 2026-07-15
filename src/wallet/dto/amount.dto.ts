import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsOptional, IsString, Matches, MaxLength } from 'class-validator';
import { Transform, type TransformFnParams } from 'class-transformer';

export class AmountDto {
  @ApiProperty({ type: String, example: '250.50', pattern: '^\\d+(?:\\.\\d{1,2})?$' })
  @IsString()
  @Matches(/^\d+(?:\.\d{1,2})?$/, {
    message: 'amount must be a decimal string with at most two decimal places',
  })
  amount: string;

  @ApiPropertyOptional({ example: 'Demo wallet operation', maxLength: 255 })
  @IsOptional()
  @IsString()
  @MaxLength(255)
  @Transform(({ value }: TransformFnParams): unknown =>
    typeof value === 'string' ? value.trim() : (value as unknown),
  )
  description?: string;
}
