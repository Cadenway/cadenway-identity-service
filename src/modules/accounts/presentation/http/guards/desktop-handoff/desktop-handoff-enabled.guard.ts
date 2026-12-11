import { CONFIG } from '@cadenway/nest-common';
import { Inject, Injectable, NotFoundException } from '@nestjs/common';
import type { CanActivate } from '@nestjs/common';

/**
 * Interface HandoffSetting
 *
 * @description
 * The part of the validated configuration the guard reads.
 */
interface HandoffSetting {
  // #region Properties
  /**
   * Property IDENTITY_DESKTOP_HANDOFF_EPOCH
   *
   * @description
   * The handoff epoch, absent while the handoff is off.
   *
   * @type {number | undefined}
   * @readonly
   */
  readonly IDENTITY_DESKTOP_HANDOFF_EPOCH?: number;
  // #endregion
}

/**
 * Class DesktopHandoffEnabledGuard
 *
 * @description
 * Answers every handoff route `404 http.not-found` while the handoff epoch is unset, before the
 * body is read, as for a route this version does not have ("Rollout of the handoff" of the
 * internal contract). The gateway turns it into `503 upstream.unavailable`.
 */
@Injectable()
export class DesktopHandoffEnabledGuard implements CanActivate {
  // #region Properties
  /**
   * Property epoch
   *
   * @description
   * The handoff epoch, `null` while the handoff is off.
   *
   * @type {number | null}
   * @readonly
   */
  private readonly epoch: number | null;
  // #endregion

  // #region Constructor
  /**
   * Constructor
   *
   * @description
   * Reads the epoch from the validated configuration.
   *
   * @param {HandoffSetting} config - The configuration of the service.
   * @constructor
   */
  public constructor(@Inject(CONFIG) config: HandoffSetting) {
    this.epoch = config.IDENTITY_DESKTOP_HANDOFF_EPOCH ?? null;
  }
  // #endregion

  // #region Methods
  /**
   * Method canActivate
   *
   * @description
   * Lets the request through only while the handoff is enabled.
   *
   * @returns {boolean} `true` when it is.
   * @throws {NotFoundException} While it is not.
   */
  public canActivate(): boolean {
    if (this.epoch === null) {
      throw new NotFoundException();
    }
    return true;
  }
  // #endregion
}
