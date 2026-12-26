# mailculvert-nestjs

[mailculvert](https://www.npmjs.com/package/mailculvert) for NestJS. Send email through your own free accounts; the library counts what each account has sent, stays below its limits and goes on with the next account when one is full or fails.

No server and no queue: it runs inside your application.

> The providers were tested against local servers that answer as documented, not yet against the real services.

## Install

Needs Node.js 22.13 or newer and NestJS 11 or 12.

```sh
npm install mailculvert-nestjs
```

Everything of `mailculvert` can be imported from `mailculvert-nestjs`: the types, `MailculvertError` and the stores.

## Configure

The library reads no environment variables. Pass your own names into its fields:

```ts
import { Module } from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { MailculvertModule } from 'mailculvert-nestjs';

@Module({
  imports: [
    MailculvertModule.forRootAsync({
      isGlobal: true,
      imports: [ConfigModule.forRoot()],
      inject: [ConfigService],
      useFactory: (config: ConfigService) => ({
        accounts: [
          {
            provider: 'gmail',
            username: config.getOrThrow<string>('SMTP_USER'),
            password: config.getOrThrow<string>('SMTP_PASS'),
            from: config.getOrThrow<string>('MAIL_FROM_GMAIL'),
          },
          {
            provider: 'resend',
            apiKey: config.getOrThrow<string>('RESEND_KEY'),
            from: config.getOrThrow<string>('MAIL_FROM'),
          },
        ],
      }),
    }),
  ],
})
export class AppModule {}
```

- `MailculvertModule.forRoot(options)` takes the options directly.
- `forRootAsync` also takes `useClass` or `useExisting` with a class that implements `MailculvertOptionsFactory`, which has one method, `createMailculvertOptions()`.
- With `isGlobal: true` every module can inject the service without importing `MailculvertModule`.
- A wrong or missing value stops the application at start with a `MailculvertError` that names the field.

The options, the providers and their fields are those of the [mailculvert README](https://www.npmjs.com/package/mailculvert). Without a `store` the counts are kept in files in `.mailculvert`. **On a host whose disk is wiped, or with several machines, use a database**: see [Stores](https://www.npmjs.com/package/mailculvert#stores).

## Send

```ts
import { Injectable } from '@nestjs/common';
import { MailculvertService } from 'mailculvert-nestjs';

@Injectable()
export class WelcomeService {
  constructor(private readonly mail: MailculvertService) {}

  async welcome(address: string) {
    await this.mail.send({ to: address, subject: 'Welcome', text: 'Hello' });
  }
}
```

`MailculvertService` has `send`, `usage` and `verify`, as `Mailculvert` has.

## Errors over HTTP

`send` rejects with a `MailculvertError`. What it means for your client is your choice, for example:

```ts
import { HttpException } from '@nestjs/common';
import { type ErrorCode, MailculvertError } from 'mailculvert-nestjs';

const STATUS: Record<ErrorCode, number> = {
  invalid_message: 400,
  idempotency_conflict: 409,
  in_progress: 409,
  rejected: 422,
  quota_exhausted: 429,
  unavailable: 503,
  unknown: 202, // It may have been sent: do not invite the client to send it again.
  invalid_config: 500,
  store: 500,
};

try {
  await this.mail.send(message);
} catch (error) {
  if (!(error instanceof MailculvertError)) throw error;
  // `error.message` names your accounts: keep it out of the answer.
  throw new HttpException({ code: error.code, retryAt: error.retryAt }, STATUS[error.code], { cause: error });
}
```

## Logs

Events go to Nest's `Logger` with the context `Mailculvert`: `sent` as debug, `attempt_failed` and `account_blocked` as warnings, `failed` and `store_error` as errors. Addresses and credentials are not logged; an account that is called after an address shows as `gmail:<address>`, so give accounts a `name` to tell them apart. An `onEvent` of your own is still called.

## Test your application

Replace the service, and nothing is sent:

```ts
const sent: Message[] = [];
const module = await Test.createTestingModule({ imports: [AppModule] })
  .overrideProvider(MailculvertService)
  .useValue({ send: async (message: Message) => void sent.push(message) })
  .compile();
```

The `useFactory` still runs, so the values that it reads with `getOrThrow` have to be set in tests too.

## License

[Apache-2.0](LICENSE)
