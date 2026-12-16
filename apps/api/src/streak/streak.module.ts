import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { ActivityBudget } from './activity-budget';
import { ActivityService } from './activity.service';
import { StreakController } from './streak.controller';
import { StreakService } from './streak.service';

/** Streak (spec 001 US7, FR-070 to FR-074). */
@Module({
  imports: [AuthModule],
  controllers: [StreakController],
  providers: [ActivityBudget, ActivityService, StreakService],
})
export class StreakModule {}
