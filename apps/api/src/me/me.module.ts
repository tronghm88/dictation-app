import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { RoleController } from './role.controller';

/** The signed-in learner's own account facts (spec 005: `GET /me/role`). */
@Module({ imports: [AuthModule], controllers: [RoleController] })
export class MeModule {}
