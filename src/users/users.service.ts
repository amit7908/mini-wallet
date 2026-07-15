import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { ClientSession, Model, Types } from 'mongoose';
import { Currency } from '../wallet/domain/currency.enum';
import { User, UserDocument } from './user.schema';

interface CreateUserInput {
  name: string;
  email: string;
  passwordHash: string;
  defaultCurrency: Currency;
}

@Injectable()
export class UsersService {
  constructor(@InjectModel(User.name) private readonly userModel: Model<User>) {}

  async create(input: CreateUserInput, session: ClientSession): Promise<UserDocument> {
    const user = new this.userModel(input);
    return user.save({ session });
  }

  async findByEmail(email: string, includePassword = false): Promise<UserDocument | null> {
    const query = this.userModel.findOne({ email: email.trim().toLowerCase() });
    if (includePassword) query.select('+passwordHash');
    return query.exec();
  }

  async findById(id: string): Promise<UserDocument | null> {
    if (!Types.ObjectId.isValid(id)) return null;
    return this.userModel.findById(id).exec();
  }

  toPublic(user: UserDocument) {
    return {
      id: user.id,
      name: user.name,
      email: user.email,
      defaultCurrency: user.defaultCurrency,
      createdAt: user.createdAt,
      updatedAt: user.updatedAt,
    };
  }
}
