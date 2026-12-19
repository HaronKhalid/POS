import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  Patch,
  Post,
  Put,
} from '@nestjs/common';
import { z } from 'zod';
import {
  CurrentMember,
  Member,
  RequirePermission,
} from '../../access/access.decorators.js';
import type { MemberContext } from '../../access/member-context.js';
import { ASSIGNABLE_ROLES } from '../../access/permissions.js';
import {
  nameSchema,
  personPhoneSchema,
  pinSchema,
} from '../auth/auth.schemas.js';
import { MembersService } from './members.service.js';

const branchIds = z.array(z.uuid()).max(99);

const createMemberSchema = z.strictObject({
  fullName: nameSchema,
  phone: personPhoneSchema.optional(),
  roleKey: z.enum(ASSIGNABLE_ROLES),
  pin: pinSchema,
  allBranches: z.boolean().optional(),
  branchIds: branchIds.optional(),
});

const updateMemberSchema = z
  .strictObject({
    fullName: nameSchema,
    phone: personPhoneSchema.nullable(),
    roleKey: z.enum(ASSIGNABLE_ROLES),
    status: z.enum(['active', 'disabled']),
    pin: pinSchema,
    allBranches: z.boolean(),
    branchIds,
  })
  .partial()
  .refine((v) => Object.keys(v).length > 0, 'Nothing to update');

const setPinSchema = z.strictObject({ pin: pinSchema });
const uuid = z.uuid();

@Controller('organizations/:organizationId')
export class MembersController {
  constructor(private readonly members: MembersService) {}

  @Get('roles')
  @RequirePermission('employees.invite')
  roles(@CurrentMember() member: MemberContext) {
    return this.members.roles(member);
  }

  @Get('members')
  @RequirePermission('employees.manage')
  list(@CurrentMember() member: MemberContext) {
    return this.members.list(member);
  }

  /** Adds an employee who signs in on the shop's devices with a PIN. */
  @Post('members')
  @RequirePermission('employees.invite')
  create(
    @CurrentMember() member: MemberContext,
    @Body({ schema: createMemberSchema })
    body: z.infer<typeof createMemberSchema>,
  ) {
    return this.members.create(member, body);
  }

  @Patch('members/:membershipId')
  @HttpCode(204)
  @RequirePermission('employees.manage')
  async update(
    @CurrentMember() member: MemberContext,
    @Param('membershipId', { schema: uuid }) membershipId: string,
    @Body({ schema: updateMemberSchema })
    body: z.infer<typeof updateMemberSchema>,
  ) {
    await this.members.update(member, membershipId, body);
  }

  /** Any member sets their own PIN, e.g. the owner before using PIN switching. */
  @Put('me/pin')
  @HttpCode(204)
  @Member()
  async setOwnPin(
    @CurrentMember() member: MemberContext,
    @Body({ schema: setPinSchema }) body: { pin: string },
  ) {
    await this.members.setOwnPin(member, body.pin);
  }
}
