import { Transform, type TransformFnParams } from 'class-transformer';
import { IsEmail, IsString, Length } from 'class-validator';
import { ApiProperty } from '@nestjs/swagger';
import { IsBcryptCompatible } from '../../common/validators/bcrypt-password.validator';

export class LoginDto {
  @ApiProperty({ example: 'alice@example.com' })
  @IsEmail()
  @Transform(({ value }: TransformFnParams): unknown =>
    typeof value === 'string' ? value.trim().toLowerCase() : (value as unknown),
  )
  email: string;

  @ApiProperty({ example: 'Password123!' })
  @IsString()
  @Length(8, 72)
  @IsBcryptCompatible()
  password: string;
}
