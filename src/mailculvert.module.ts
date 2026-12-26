import { Module } from '@nestjs/common';

import { ConfigurableModuleClass } from './mailculvert.module-definition.js';
import { MailculvertService } from './mailculvert.service.js';

@Module({ providers: [MailculvertService], exports: [MailculvertService] })
export class MailculvertModule extends ConfigurableModuleClass {}
