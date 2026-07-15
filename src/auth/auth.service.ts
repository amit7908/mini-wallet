import { randomUUID } from 'node:crypto';
import { HttpStatus, Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import { InjectConnection, InjectModel } from '@nestjs/mongoose';
import * as bcrypt from 'bcrypt';
import { Connection, Model } from 'mongoose';
import type { StringValue } from 'ms';
import { AppException } from '../common/errors/app.exception';
import { ErrorCode } from '../common/errors/error-code.enum';
import { UsersService } from '../users/users.service';
import { Wallet } from '../wallet/wallet.schema';
import { Money } from '../wallet/domain/money.value-object';
import { LoginDto } from './dto/login.dto';
import { RegisterDto } from './dto/register.dto';

@Injectable()
export class AuthService {
  private readonly logger = new Logger(AuthService.name);

  constructor(
    private readonly usersService: UsersService,
    @InjectModel(Wallet.name) private readonly walletModel: Model<Wallet>,
    @InjectConnection() private readonly connection: Connection,
    private readonly jwtService: JwtService,
    private readonly configService: ConfigService,
  ) {}

  async register(dto: RegisterDto) {
    if (await this.usersService.findByEmail(dto.email)) {
      throw new AppException(
        ErrorCode.EMAIL_EXISTS,
        'Email is already registered',
        HttpStatus.CONFLICT,
      );
    }

    const rounds = this.configService.getOrThrow<number>('BCRYPT_ROUNDS');
    const passwordHash = await bcrypt.hash(dto.password, rounds);
    const session = await this.connection.startSession();

    try {
      session.startTransaction();
      const user = await this.usersService.create(
        {
          name: dto.name,
          email: dto.email,
          passwordHash,
          defaultCurrency: dto.defaultCurrency,
        },
        session,
      );
      const wallet = new this.walletModel({
        userId: user._id,
        balanceMinor: 0,
        currency: dto.defaultCurrency,
      });
      await wallet.save({ session });
      await session.commitTransaction();
      this.logger.log({ userId: user.id }, 'User registered');
      return {
        user: this.usersService.toPublic(user),
        wallet: {
          id: wallet.id,
          userId: user.id,
          balance: Money.fromMinorUnits(0, dto.defaultCurrency).toDecimalString(),
          minorUnits: 0,
          currency: dto.defaultCurrency,
        },
      };
    } catch (error) {
      if (session.inTransaction()) {
        try {
          await session.abortTransaction();
        } catch {
          // MongoDB may have already aborted the transaction that raised this error.
        }
      }
      if (this.isDuplicateKey(error)) {
        throw new AppException(
          ErrorCode.EMAIL_EXISTS,
          'Email is already registered',
          HttpStatus.CONFLICT,
        );
      }
      throw error;
    } finally {
      await session.endSession();
    }
  }

  async login(dto: LoginDto) {
    const user = await this.usersService.findByEmail(dto.email, true);
    if (!user || !(await bcrypt.compare(dto.password, user.passwordHash))) {
      throw new AppException(
        ErrorCode.INVALID_CREDENTIALS,
        'Invalid email or password',
        HttpStatus.UNAUTHORIZED,
      );
    }

    const expiresIn = this.configService.getOrThrow<string>('JWT_EXPIRES_IN') as StringValue;
    const accessToken = await this.jwtService.signAsync(
      {},
      {
        algorithm: 'HS256',
        subject: user.id,
        jwtid: randomUUID(),
        issuer: this.configService.getOrThrow<string>('JWT_ISSUER'),
        audience: this.configService.getOrThrow<string>('JWT_AUDIENCE'),
        expiresIn,
      },
    );
    this.logger.log({ userId: user.id }, 'User logged in');
    return { accessToken, tokenType: 'Bearer', expiresIn };
  }

  async profile(userId: string) {
    const user = await this.usersService.findById(userId);
    if (!user) {
      throw new AppException(
        ErrorCode.INVALID_TOKEN,
        'User no longer exists',
        HttpStatus.UNAUTHORIZED,
      );
    }
    return this.usersService.toPublic(user);
  }

  private isDuplicateKey(error: unknown): error is { code: number } {
    return typeof error === 'object' && error !== null && 'code' in error && error.code === 11000;
  }
}
