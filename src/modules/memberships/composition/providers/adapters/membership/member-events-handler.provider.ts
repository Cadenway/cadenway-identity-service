import { EventConsumers } from '@cadenway/nest-messaging';
import type { EventRedelivery } from '@cadenway/nest-messaging';
import type { FactoryProvider } from '@nestjs/common';

import { ApplyMembershipChange } from '../../../../application/use-cases/commands/membership/apply-membership-change/apply-membership-change.use-case.js';
import { ApplyOwnershipTransfer } from '../../../../application/use-cases/commands/membership/apply-ownership-transfer/apply-ownership-transfer.use-case.js';
import { MemberEventsHandler } from '../../../../presentation/messaging/handlers/membership/member-events.handler.js';
import { MEMBER_EVENTS_REDELIVERY } from '../../../tokens/membership/member-events-redelivery.token.js';

/**
 * Constant memberEventsHandlerProvider
 *
 * @description
 * Builds the handler of the three member events and of the transfer of ownership on the durable
 * consumers of the kit, the use cases of the copy and the redelivery schedule bound to
 * `MEMBER_EVENTS_REDELIVERY`.
 *
 * @type {FactoryProvider<MemberEventsHandler>}
 */
export const memberEventsHandlerProvider: FactoryProvider<MemberEventsHandler> = {
  provide: MemberEventsHandler,
  inject: [EventConsumers, ApplyMembershipChange, ApplyOwnershipTransfer, MEMBER_EVENTS_REDELIVERY],
  useFactory: (
    consumers: EventConsumers,
    applyMembershipChange: ApplyMembershipChange,
    applyOwnershipTransfer: ApplyOwnershipTransfer,
    redelivery: EventRedelivery,
  ): MemberEventsHandler =>
    new MemberEventsHandler(consumers, applyMembershipChange, applyOwnershipTransfer, redelivery),
};
