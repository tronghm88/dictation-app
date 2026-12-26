import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { HomeController } from './home.controller';
import { HomeService } from './home.service';
import { TotalsService } from './totals.service';
import { WeekService } from './week.service';

/** The learner's home page (spec 010). */
@Module({
  imports: [AuthModule],
  controllers: [HomeController],
  providers: [HomeService, WeekService, TotalsService],
})
export class HomeModule {}
