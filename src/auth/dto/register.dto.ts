import { Transform, type TransformFnParams } from 'class-transformer';
import { IsEmail, IsEnum, IsString, Length, Matches, MaxLength } from 'class-validator';
import { ApiProperty } from '@nestjs/swagger';
import { IsBcryptCompatible } from '../../common/validators/bcrypt-password.validator';
import { Currency } from '../../wallet/domain/currency.enum';

export class RegisterDto {
  @ApiProperty({ example: 'Alice' })
  @IsString()
  @Length(2, 100)
  @Transform(({ value }: TransformFnParams): unknown =>
    typeof value === 'string' ? value.trim() : (value as unknown),
  )
  name: string;

  @ApiProperty({ example: 'alice@example.com' })
  @IsEmail()
  @MaxLength(254)
  @Transform(({ value }: TransformFnParams): unknown =>
    typeof value === 'string' ? value.trim().toLowerCase() : (value as unknown),
  )
  email: string;

  @ApiProperty({ example: 'Password123!' })
  @IsString()
  @Length(8, 72)
  @IsBcryptCompatible()
  @Matches(/^(?=.*[A-Za-z])(?=.*\d).+$/, {
    message: 'password must contain at least one letter and one number',
  })
  password: string;

  @ApiProperty({ enum: Currency, example: Currency.USD })
  @IsEnum(Currency)
  defaultCurrency: Currency;
}
