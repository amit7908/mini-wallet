import { ValidateBy, type ValidationOptions } from 'class-validator';

export function IsBcryptCompatible(validationOptions?: ValidationOptions): PropertyDecorator {
  return ValidateBy(
    {
      name: 'isBcryptCompatible',
      validator: {
        validate: (value: unknown) =>
          typeof value === 'string' && Buffer.byteLength(value, 'utf8') <= 72,
        defaultMessage: () => 'password must not exceed 72 UTF-8 bytes',
      },
    },
    validationOptions,
  );
}
