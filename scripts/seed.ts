import 'dotenv/config';
import * as bcrypt from 'bcrypt';
import mongoose from 'mongoose';
import { Transaction, TransactionSchema } from '../src/transaction/transaction.schema';
import { User, UserSchema } from '../src/users/user.schema';
import { Currency } from '../src/wallet/domain/currency.enum';
import { Wallet, WalletSchema } from '../src/wallet/wallet.schema';

const DEMO_EMAILS = ['alice@example.com', 'bob@example.com'];
const DEMO_PASSWORD = 'Password123!';

async function seed(): Promise<void> {
  if (process.env.NODE_ENV === 'production') {
    throw new Error('The demo seed is disabled in production');
  }
  const uri = process.env.MONGODB_URI;
  if (!uri) throw new Error('MONGODB_URI is required');

  await mongoose.connect(uri);
  const UserModel = mongoose.model<User>(User.name, UserSchema);
  const WalletModel = mongoose.model<Wallet>(Wallet.name, WalletSchema);
  const TransactionModel = mongoose.model<Transaction>(Transaction.name, TransactionSchema);
  await Promise.all([UserModel.init(), WalletModel.init(), TransactionModel.init()]);
  const session = await mongoose.connection.startSession();

  try {
    session.startTransaction();
    const oldUsers = await UserModel.find({ email: { $in: DEMO_EMAILS } }).session(session);
    const oldUserIds = oldUsers.map((user) => user._id);
    const oldWallets = await WalletModel.find({ userId: { $in: oldUserIds } }).session(session);
    const oldWalletIds = oldWallets.map((wallet) => wallet._id);

    if (oldUserIds.length > 0 || oldWalletIds.length > 0) {
      await TransactionModel.deleteMany({
        $or: [
          { initiatedByUserId: { $in: oldUserIds } },
          { walletId: { $in: oldWalletIds } },
          { senderWalletId: { $in: oldWalletIds } },
          { receiverWalletId: { $in: oldWalletIds } },
        ],
      }).session(session);
      await WalletModel.deleteMany({ userId: { $in: oldUserIds } }).session(session);
      await UserModel.deleteMany({ _id: { $in: oldUserIds } }).session(session);
    }

    const passwordHash = await bcrypt.hash(DEMO_PASSWORD, 12);
    const [alice, bob] = await UserModel.create(
      [
        {
          name: 'Alice',
          email: DEMO_EMAILS[0],
          passwordHash,
          defaultCurrency: Currency.USD,
        },
        {
          name: 'Bob',
          email: DEMO_EMAILS[1],
          passwordHash,
          defaultCurrency: Currency.INR,
        },
      ],
      { session, ordered: true },
    );

    await WalletModel.create(
      [
        {
          userId: alice._id,
          currency: Currency.USD,
          balanceMinor: 1_000_000,
        },
        {
          userId: bob._id,
          currency: Currency.INR,
          balanceMinor: 5_000_000,
        },
      ],
      { session, ordered: true },
    );
    await session.commitTransaction();

    console.info('Demo accounts reset successfully');
    console.info(`Alice: ${DEMO_EMAILS[0]} / ${DEMO_PASSWORD} / USD 10000.00`);
    console.info(`Bob:   ${DEMO_EMAILS[1]} / ${DEMO_PASSWORD} / INR 50000.00`);
  } catch (error) {
    if (session.inTransaction()) await session.abortTransaction();
    throw error;
  } finally {
    await session.endSession();
    await mongoose.disconnect();
  }
}

void seed().catch((error: unknown) => {
  console.error(error);
  process.exitCode = 1;
});
