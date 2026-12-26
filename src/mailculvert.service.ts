import { Inject, Injectable, Logger } from '@nestjs/common';
import { Mailculvert, type MailculvertEvent, type Options } from 'mailculvert';

import { MODULE_OPTIONS_TOKEN } from './mailculvert.module-definition.js';

/** `send`, `usage` and `verify` of `Mailculvert`, with its events in Nest's log. */
@Injectable()
export class MailculvertService extends Mailculvert {
  constructor(@Inject(MODULE_OPTIONS_TOKEN) options: Options) {
    super(withLogger(options));
  }
}

const logger = new Logger('Mailculvert');
const LEVELS = {
  sent: 'debug',
  attempt_failed: 'warn',
  account_blocked: 'warn',
  failed: 'error',
  store_error: 'error',
} as const satisfies Record<MailculvertEvent['type'], keyof Logger>;
const ADDRESS = /[^\s:;,()<>"'=]*@[^\s:;,()<>"'=]+/g;

function log({ type, reason, at, ...names }: MailculvertEvent): void {
  const fields = Object.entries(names).map(([name, value]) => `${name}=${value}`);
  const line = [type, ...fields, reason].filter(Boolean).join(' ');
  // An account of Gmail or SMTP is called after its user name, which is an address.
  logger[LEVELS[type]](line.replace(ADDRESS, '<address>'));
}

function withLogger(options: Options): Options {
  const own = options?.onEvent;
  // What the library refuses goes to it as it is, so that its own error says why.
  if (typeof options !== 'object' || options === null || (own !== undefined && typeof own !== 'function')) {
    return options;
  }
  return {
    ...options,
    onEvent: (event) => {
      try {
        log(event);
      } catch {
        // A logger of the application that throws must not keep its `onEvent` from running.
      }
      // Returned, so that the library also catches a promise that rejects.
      return own?.(event);
    },
  };
}
