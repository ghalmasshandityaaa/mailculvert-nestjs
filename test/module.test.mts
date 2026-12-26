import 'reflect-metadata';

import assert from 'node:assert/strict';
import { createServer, type IncomingHttpHeaders } from 'node:http';
import type { AddressInfo } from 'node:net';
import { after, beforeEach, describe, it } from 'node:test';
import { setImmediate as tick } from 'node:timers/promises';

import { Global, Injectable, type LoggerService, Module, type Type } from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { NestFactory } from '@nestjs/core';
import { Test } from '@nestjs/testing';
import {
  Mailculvert,
  type MailculvertEvent,
  MailculvertError,
  MailculvertModule,
  type MailculvertOptionsFactory,
  MailculvertService,
  memoryStore,
  type Options,
  type Store,
} from 'mailculvert-nestjs';

// A vendor on this machine that answers as Resend does, by the key of the request.
const seen: { method: string; headers: IncomingHttpHeaders; body: string }[] = [];
const server = createServer((request, response) => {
  let body = '';
  request.on('data', (chunk) => (body += chunk));
  request.on('end', () => {
    seen.push({ method: request.method!, headers: request.headers, body });
    const key = request.headers.authorization;
    const [status, answer] =
      key === 'Bearer re_full'
        ? [429, { name: 'rate_limit_exceeded', message: 'slow down' }]
        : key === 'Bearer re_refuses'
          ? [422, { name: 'validation_error', message: 'bad ann@example.net and re_refuses' }]
          : [200, { id: 'vendor-id' }];
    response.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(answer));
  });
});
await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
after(() => server.close());
const baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

const account = (apiKey = 're_good', name?: string) =>
  ({ provider: 'resend', apiKey, name, from: 'App <hi@example.com>', baseUrl }) as const;
const options = (more: Partial<Options> = {}): Options => ({
  accounts: [account()],
  store: memoryStore(),
  ...more,
});
const message = { to: 'ann@example.net', subject: 'Hello', text: 'Hi Ann' };

const lines: [level: string, text: string, context: unknown][] = [];
// Nest passes the context last, after an empty stack for `error`.
const note = (level: string) => (text: unknown, ...rest: unknown[]) => void lines.push([level, String(text), rest.at(-1)]);
const logger: LoggerService = { log: note('log'), error: note('error'), warn: note('warn'), debug: note('debug') };
const ours = () => lines.filter(([, , context]) => context === 'Mailculvert');
const levels = () => ours().map(([level, text]) => `${level} ${text.split(' ')[0]}`);

beforeEach(() => {
  seen.length = 0;
  lines.length = 0;
});

async function start(module: Type<unknown> | ReturnType<typeof MailculvertModule.forRoot>) {
  const app = await NestFactory.createApplicationContext(module, { logger, abortOnError: false });
  after(() => app.close());
  return app;
}

/** A feature that uses the service without importing the module. */
@Injectable()
class Welcome {
  readonly mail: MailculvertService;
  constructor(mail: MailculvertService) {
    this.mail = mail;
  }
}
@Module({ providers: [Welcome], exports: [Welcome] })
class Feature {}

async function delivers(service: MailculvertService) {
  const result = await service.send(message);
  assert.equal(result.messageId, 'vendor-id');
  assert.deepEqual(result.accepted, ['ann@example.net']);
  assert.equal(JSON.parse(seen.at(-1)!.body).subject, 'Hello');
}

describe('configuration', () => {
  it('forRoot: send, usage and verify', async () => {
    const service = (await start(MailculvertModule.forRoot(options()))).get(MailculvertService);
    await delivers(service);
    assert.equal(seen[0]!.headers.authorization, 'Bearer re_good');
    const [usage] = await service.usage();
    assert.equal(usage!.limits[0]!.used, 1);
    assert.deepEqual(await service.verify(), [{ account: 'resend', ok: true, reason: '' }]);
    assert.equal(seen.at(-1)!.method, 'GET');
  });

  it('forRootAsync: useFactory with ConfigService', async () => {
    @Module({
      imports: [
        MailculvertModule.forRootAsync({
          imports: [ConfigModule.forRoot({ ignoreEnvFile: true, load: [() => ({ RESEND_API_KEY: 're_config' })] })],
          inject: [ConfigService],
          useFactory: (config: ConfigService) => ({
            accounts: [
              { provider: 'resend', apiKey: config.getOrThrow<string>('RESEND_API_KEY'), from: 'a@example.com', baseUrl },
            ],
            store: memoryStore(),
          }),
        }),
      ],
      providers: [Welcome],
    })
    class App {}
    await delivers((await start(App)).get(Welcome).mail);
    assert.equal(seen[0]!.headers.authorization, 'Bearer re_config');
  });

  @Injectable()
  class Factory implements MailculvertOptionsFactory {
    async createMailculvertOptions() {
      return options();
    }
  }

  it('forRootAsync: useClass, with a promise', async () => {
    const app = await start(MailculvertModule.forRootAsync({ useClass: Factory }));
    await delivers(app.get(MailculvertService));
  });

  it('forRootAsync: useExisting', async () => {
    let made = 0;
    @Injectable()
    class Existing implements MailculvertOptionsFactory {
      constructor() {
        made++;
      }
      createMailculvertOptions() {
        return options();
      }
    }
    @Module({ providers: [Existing], exports: [Existing] })
    class SettingsModule {}
    const app = await start(MailculvertModule.forRootAsync({ imports: [SettingsModule], useExisting: Existing }));
    await delivers(app.get(MailculvertService));
    assert.equal(made, 1);
  });

  it('isGlobal reaches a feature module, with forRoot and forRootAsync', async () => {
    for (const mail of [
      MailculvertModule.forRoot({ ...options(), isGlobal: true }),
      MailculvertModule.forRootAsync({ isGlobal: true, useFactory: () => options() }),
    ]) {
      @Module({ imports: [mail, Feature] })
      class App {}
      await delivers((await start(App)).get(Welcome).mail);
    }
  });

  it('is not global without isGlobal', async () => {
    @Module({ imports: [MailculvertModule.forRoot(options()), Feature] })
    class App {}
    await assert.rejects(start(App), /can't resolve dependencies of the Welcome/);
  });

  it('a global module may give the settings', async () => {
    @Global()
    @Module({ providers: [Factory], exports: [Factory] })
    class SettingsModule {}
    @Module({ imports: [SettingsModule, MailculvertModule.forRootAsync({ useExisting: Factory })] })
    class App {}
    await delivers((await start(App)).get(MailculvertService));
  });

  it('stops the start with the error of the library', async () => {
    const invalid = [
      { accounts: [] },
      { accounts: [{ provider: 'resend', from: 'a@example.com' }] },
      { ...options(), onEvent: 'no function' },
      { ...options(), unknownField: 1 },
      undefined,
      null,
    ] as unknown as Options[];
    for (const wrong of invalid) {
      let expected: unknown;
      try {
        new Mailculvert(wrong);
      } catch (error) {
        expected = error;
      }
      assert.ok(expected instanceof MailculvertError);
      await assert.rejects(start(MailculvertModule.forRootAsync({ useFactory: () => wrong })), {
        name: 'MailculvertError',
        code: 'invalid_config',
        message: expected.message,
      });
    }
  });

  it('can be replaced in tests', async () => {
    const sent: unknown[] = [];
    @Module({ imports: [MailculvertModule.forRoot({ ...options(), isGlobal: true }), Feature] })
    class App {}
    const module = await Test.createTestingModule({ imports: [App] })
      .overrideProvider(MailculvertService)
      .useValue({ send: async (one: unknown) => void sent.push(one) })
      .compile();
    await module.get(Welcome).mail.send(message);
    assert.deepEqual(sent, [message]);
    assert.equal(seen.length, 0);
    await module.close();
  });
});

describe('events', () => {
  const serviceWith = async (more: Partial<Options>) =>
    (await start(MailculvertModule.forRoot(options(more)))).get(MailculvertService);
  const noSecrets = () => {
    for (const [, text] of ours()) assert.doesNotMatch(text, /@|re_(good|full|refuses)/);
  };

  it('logs a sent message as debug', async () => {
    const service = await serviceWith({});
    const { id } = await service.send(message);
    assert.deepEqual(ours(), [['debug', `sent id=${id} account=resend provider=resend outcome=accepted`, 'Mailculvert']]);
  });

  it('logs a failed attempt and a block as warnings, without the address in the name of an account', async () => {
    const service = await serviceWith({ accounts: [account('re_full', 'me@example.com'), account()] });
    await service.send(message);
    assert.deepEqual(levels(), ['warn attempt_failed', 'warn account_blocked', 'debug sent']);
    assert.match(ours()[0]![1], /account=<address> provider=resend outcome=throttled/);
    noSecrets();
  });

  it('logs a failed message as an error', async () => {
    const service = await serviceWith({ accounts: [account('re_refuses')] });
    await assert.rejects(service.send(message), { code: 'rejected' });
    assert.deepEqual(levels(), ['warn attempt_failed', 'error failed']);
    noSecrets();
  });

  it('logs trouble of the store as an error', async () => {
    const good = memoryStore();
    const store: Store = {
      load: (key) => good.load(key),
      save: async (key, value, version) => {
        if (seen.length > 0) throw new Error('no connection to admin@db.example.com');
        return good.save(key, value, version);
      },
    };
    const service = await serviceWith({ store });
    await service.send({ ...message, idempotencyKey: 'one' });
    assert.deepEqual(levels(), ['debug sent', 'error store_error']);
    noSecrets();
  });

  it('runs the onEvent of the application, whatever it or the logger throws', async () => {
    const types: MailculvertEvent['type'][] = [];
    const failing = [
      (event: MailculvertEvent) => {
        types.push(event.type);
        throw new Error('broken');
      },
      async (event: MailculvertEvent) => {
        types.push(event.type);
        throw new Error('broken');
      },
    ];
    for (const onEvent of failing) await delivers(await serviceWith({ onEvent }));

    const app = await start(MailculvertModule.forRoot(options({ onEvent: (event) => void types.push(event.type) })));
    app.useLogger({
      ...logger,
      debug: () => {
        throw new Error('broken logger');
      },
    });
    await delivers(app.get(MailculvertService));
    await tick();
    assert.deepEqual(types, ['sent', 'sent', 'sent']);
  });
});
