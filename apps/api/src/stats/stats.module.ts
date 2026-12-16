import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { StatsController } from './stats.controller';
import { StatsService } from './stats.service';

/** Stats (spec 001 US5, FR-063). */
@Module({ imports: [AuthModule], controllers: [StatsController], providers: [StatsService] })
export class StatsModule {}
