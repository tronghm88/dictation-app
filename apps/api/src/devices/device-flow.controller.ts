import { Body, Controller, HttpCode, Post, UseGuards } from '@nestjs/common';
import { CurrentUserId, JwtAuthGuard } from '../auth/jwt-auth.guard';
import { validateBody } from '../common/http/validate';
import { DeviceFlowService, type DeviceStartResult } from './device-flow.service';

const START_SCHEMA = {
  type: 'object',
  required: ['deviceName'],
  properties: { deviceName: { type: 'string', minLength: 1, maxLength: 100 } },
} as const;
const CONFIRM_SCHEMA = {
  type: 'object',
  required: ['userCode'],
  properties: { userCode: { type: 'string', minLength: 8, maxLength: 16 } },
} as const;
const TOKEN_SCHEMA = {
  type: 'object',
  required: ['deviceCode'],
  properties: { deviceCode: { type: 'string', minLength: 1, maxLength: 200 } },
} as const;

/** Device flow: start/token are called by the worker (no auth), confirm by the learner (JWT). */
@Controller('auth/device')
export class DeviceFlowController {
  constructor(private readonly flow: DeviceFlowService) {}

  @Post('start')
  @HttpCode(200)
  start(@Body() body: unknown): Promise<DeviceStartResult> {
    const { deviceName } = validateBody<{ deviceName: string }>(START_SCHEMA, body);
    return this.flow.start(deviceName.trim() || 'Worker');
  }

  @Post('confirm')
  @HttpCode(204)
  @UseGuards(JwtAuthGuard)
  async confirm(@CurrentUserId() userId: string, @Body() body: unknown): Promise<void> {
    const { userCode } = validateBody<{ userCode: string }>(CONFIRM_SCHEMA, body);
    await this.flow.confirm(userId, userCode);
  }

  @Post('token')
  @HttpCode(200)
  token(@Body() body: unknown): Promise<{ deviceToken: string }> {
    const { deviceCode } = validateBody<{ deviceCode: string }>(TOKEN_SCHEMA, body);
    return this.flow.token(deviceCode);
  }
}
