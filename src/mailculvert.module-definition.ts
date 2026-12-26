import { ConfigurableModuleBuilder } from '@nestjs/common';
import type { Options } from 'mailculvert';

/** For `useClass` and `useExisting` of `MailculvertModule.forRootAsync`. */
export interface MailculvertOptionsFactory {
  createMailculvertOptions(): Options | Promise<Options>;
}

export const { ConfigurableModuleClass, MODULE_OPTIONS_TOKEN } = new ConfigurableModuleBuilder<Options>()
  .setClassMethodName('forRoot')
  .setFactoryMethodName('createMailculvertOptions')
  .setExtras({ isGlobal: false }, (definition, { isGlobal }) => ({ ...definition, global: isGlobal }))
  .build();
